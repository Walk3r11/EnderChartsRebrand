import { Buffer } from "node:buffer";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import process from "node:process";
import { Readable, Transform } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import {
  ingressIpHeader,
  ingressKeyHeader,
  readIngressKey,
  trustedIngressAddress,
} from "@endercharts/config/ingress";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const maximumBodyBytes = 64 * 1024;

function uploadBodyLimit() {
  const value = process.env.ARTWORK_MAX_UPLOAD_BYTES ?? "6291456";
  if (!/^[0-9]+$/.test(value)) return maximumBodyBytes;
  const bytes = Number(value);
  return bytes >= 128 * 1024 && bytes <= 12 * 1024 * 1024
    ? bytes
    : maximumBodyBytes;
}
const requestTimeoutMs = 15_000;
const requestHeaders = [
  "origin",
  "cookie",
  "content-type",
  "referer",
  "sec-fetch-site",
  "sec-fetch-mode",
  "sec-fetch-dest",
  "if-none-match",
];
const responseHeaders = [
  "allow",
  "cache-control",
  "content-encoding",
  "content-language",
  "content-security-policy",
  "content-type",
  "etag",
  "last-modified",
  "referrer-policy",
  "retry-after",
  "strict-transport-security",
  "vary",
  "x-content-type-options",
  "x-frame-options",
];

type RouteContext = { params: Promise<{ path: string[] }> };

function jsonError(status: number, message: string): Response {
  return Response.json(
    { statusCode: status, message },
    { status, headers: { "cache-control": "private, no-store" } },
  );
}

function exactOrigin(value: string | undefined): URL | undefined {
  if (!value) return;
  try {
    const url = new URL(value);
    if (["http:", "https:"].includes(url.protocol) && url.origin === value)
      return url;
  } catch {
    return;
  }
}

function proxyOrigins() {
  const environment =
    process.env.APP_ENV ??
    (process.env.NODE_ENV === "production" ? "production" : "local");
  if (!["local", "test", "staging", "production"].includes(environment)) return;
  const local = environment === "local" || environment === "test";
  const internal = exactOrigin(
    process.env.API_INTERNAL_ORIGIN ??
      (local ? "http://127.0.0.1:3001" : undefined),
  );
  const publicOrigin = exactOrigin(
    process.env.AUTH_PUBLIC_ORIGIN ??
      (local ? "http://127.0.0.1:3000" : undefined),
  );

  if (!internal || !publicOrigin || internal.origin === publicOrigin.origin)
    return;
  if (!local && publicOrigin.protocol !== "https:") return;
  if (
    publicOrigin.protocol === "http:" &&
    !["127.0.0.1", "localhost", "[::1]"].includes(publicOrigin.hostname)
  )
    return;

  return { internal, publicOrigin };
}

function copyHeaders(source: Headers, allowed: readonly string[]): Headers {
  const headers = new Headers();
  for (const name of allowed) {
    const value = source.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

class BodyTooLarge extends Error {}

function requestUpstream(
  target: URL,
  method: string,
  headers: Headers,
  body: ArrayBuffer | ReadableStream<Uint8Array> | undefined,
  signal: AbortSignal,
  maximumBytes: number,
): Promise<IncomingMessage> {
  // Fetch would replace the browser's Sec-Fetch-Mode with its own mode.
  const send = target.protocol === "https:" ? httpsRequest : httpRequest;
  if (body instanceof ArrayBuffer)
    headers.set("content-length", String(body.byteLength));
  return new Promise((resolve, reject) => {
    const request = send(
      target,
      { method, headers: Object.fromEntries(headers), signal },
      resolve,
    );
    request.once("error", reject);
    if (!body || body instanceof ArrayBuffer) {
      request.end(body ? Buffer.from(body) : undefined);
      return;
    }

    const source = Readable.fromWeb(body as NodeReadableStream<Uint8Array>);
    let received = 0;
    const cap = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length;
        if (received > maximumBytes) callback(new BodyTooLarge());
        else callback(null, chunk);
      },
    });
    const stop = () => {
      source.destroy();
      cap.destroy();
    };
    request.once("close", stop);
    request.once("response", (response) => {
      if ((response.statusCode ?? 500) >= 400 && !request.writableEnded) {
        cap.unpipe(request);
        stop();
        request.end();
      }
    });
    source.on("error", (error) => request.destroy(error));
    cap.on("error", (error) => request.destroy(error));
    source.pipe(cap).pipe(request);
  });
}

const oversizedBody = Symbol("oversized body");

async function readBody(
  request: Request,
  signal: AbortSignal,
  maximumBytes: number,
): Promise<ArrayBuffer | undefined | typeof oversizedBody> {
  if (!request.body) return;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    signal.throwIfAborted();
    for (;;) {
      const { done, value } = await reader.read();
      signal.throwIfAborted();
      if (done) break;
      size += value.byteLength;
      if (size > maximumBytes) {
        cancel();
        return oversizedBody;
      }
      chunks.push(value);
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    reader.releaseLock();
  }

  const body = new ArrayBuffer(size);
  const bytes = new Uint8Array(body);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function forwardedLocation(
  location: string,
  target: URL,
  publicOrigin: URL,
): string | undefined {
  try {
    const redirect = new URL(
      location,
      new URL(target.pathname + target.search, publicOrigin),
    );
    if (
      redirect.protocol === publicOrigin.protocol &&
      redirect.origin === publicOrigin.origin &&
      !redirect.username &&
      !redirect.password
    )
      return redirect.href;
  } catch {
    return;
  }
}

async function forward(
  request: Request,
  context: RouteContext,
): Promise<Response> {
  const { path } = await context.params;
  if (
    path.length < 2 ||
    !["auth", "v1"].includes(path[0] ?? "") ||
    path.some(
      (segment) => !/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,255}$/.test(segment),
    )
  ) {
    return jsonError(404, "Resource not found");
  }

  const origins = proxyOrigins();
  if (!origins) return jsonError(503, "Service unavailable");
  const target = new URL("/api/" + path.join("/"), origins.internal);
  target.search = new URL(request.url).search;

  const read = request.method === "GET" || request.method === "HEAD";
  const artworkUpload =
    request.method === "POST" && path.join("/") === "v1/admin/artwork/uploads";
  const maximumBytes = artworkUpload ? uploadBodyLimit() : maximumBodyBytes;
  if (
    artworkUpload &&
    request.headers.get("origin") !== origins.publicOrigin.origin
  )
    return jsonError(403, "Request origin is not allowed");
  const length = request.headers.get("content-length");
  if (length !== null) {
    if (!/^\d+$/.test(length)) return jsonError(400, "Invalid request");
    if (Number(length) > maximumBytes)
      return jsonError(413, "Request body is too large");
  }

  const deadline = AbortSignal.timeout(requestTimeoutMs);
  const signal = AbortSignal.any([request.signal, deadline]);
  let body: Awaited<ReturnType<typeof readBody>> | ReadableStream<Uint8Array>;
  try {
    body = read
      ? undefined
      : artworkUpload
        ? (request.body ?? undefined)
        : await readBody(request, signal, maximumBytes);
    if (body === oversizedBody)
      return jsonError(413, "Request body is too large");
  } catch {
    return deadline.aborted
      ? jsonError(504, "Service timed out")
      : jsonError(400, "Invalid request");
  }

  const headers = copyHeaders(request.headers, requestHeaders);
  const key = readIngressKey(process.env.AUTH_INGRESS_SHARED_SECRET);
  const address = trustedIngressAddress(
    key,
    request.headers.get(ingressKeyHeader),
    request.headers.get(ingressIpHeader),
  );
  if (key && address) {
    headers.set(ingressIpHeader, address);
    headers.set(ingressKeyHeader, key);
  }
  if (artworkUpload && length !== null) headers.set("content-length", length);
  let response: IncomingMessage;
  try {
    response = await requestUpstream(
      target,
      request.method,
      headers,
      body,
      signal,
      maximumBytes,
    );
  } catch (error) {
    if (error instanceof BodyTooLarge)
      return jsonError(413, "Request body is too large");
    return deadline.aborted
      ? jsonError(504, "Service timed out")
      : jsonError(502, "Service unavailable");
  }

  const status = response.statusCode ?? 502;
  const outgoing = new Headers();
  for (const name of responseHeaders) {
    for (const value of response.headersDistinct[name] ?? [])
      outgoing.append(name, value);
  }

  const locations = response.headersDistinct.location ?? [];
  if (locations.length) {
    const [location] = locations;
    const redirect =
      locations.length === 1 &&
      location !== undefined &&
      forwardedLocation(location, target, origins.publicOrigin);
    if (!redirect) {
      response.destroy();
      return jsonError(502, "Invalid service response");
    }
    outgoing.set("location", redirect);
  }
  const cookies = response.headersDistinct["set-cookie"] ?? [];
  for (const cookie of cookies) outgoing.append("set-cookie", cookie);

  const privateRoute =
    path[0] === "auth" || ["admin", "me", "artist"].includes(path[1] ?? "");
  if (
    privateRoute ||
    !read ||
    status >= 400 ||
    headers.has("cookie") ||
    cookies.length
  ) {
    outgoing.set("cache-control", "private, no-store");
  }

  if (request.method === "HEAD" || [204, 205, 304].includes(status)) {
    response.resume();
    return new Response(null, { status, headers: outgoing });
  }
  const downstream = Readable.toWeb(response) as ReadableStream<Uint8Array>;
  return new Response(downstream, { status, headers: outgoing });
}

export {
  forward as GET,
  forward as HEAD,
  forward as POST,
  forward as PATCH,
  forward as PUT,
  forward as DELETE,
};
