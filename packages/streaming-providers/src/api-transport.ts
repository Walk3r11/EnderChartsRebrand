import type { CollectionFailure } from "./index.js";

export type AuthorizedProviderTransport = (
  url: URL,
  options: { signal: AbortSignal; redirect: "manual" },
) => Promise<Response>;

export class ProviderReadError extends Error {
  constructor(readonly outcome: CollectionFailure) {
    super(outcome.status);
    this.name = "ProviderReadError";
  }
}

export function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new ProviderReadError({ status: "invalid_response" });
  return value as Record<string, unknown>;
}

export function requiredText(input: unknown): string {
  if (typeof input !== "string" || !input.trim() || input.length > 500)
    throw new ProviderReadError({ status: "invalid_response" });
  return input.trim();
}

function retryAfterMs(response: Response): number | undefined {
  const value = response.headers.get("retry-after");
  if (!value) return undefined;
  const milliseconds = /^\d+$/.test(value)
    ? Number(value) * 1_000
    : Date.parse(value) - Date.now();
  return Number.isSafeInteger(milliseconds) && milliseconds >= 0
    ? milliseconds
    : undefined;
}

export async function readResponse(
  transport: AuthorizedProviderTransport,
  url: URL,
  signal: AbortSignal,
): Promise<Response> {
  signal.throwIfAborted();
  const result = await transport(url, { signal, redirect: "manual" });
  signal.throwIfAborted();
  if (
    result.redirected ||
    (result.url && new URL(result.url).origin !== url.origin)
  )
    throw new ProviderReadError({ status: "invalid_response" });
  return result;
}

export function expectOk(response: Response): void {
  if (response.ok) return;
  switch (response.status) {
    case 401:
      throw new ProviderReadError({ status: "authentication_failure" });
    case 403:
      throw new ProviderReadError({ status: "permission_denied" });
    case 404:
      throw new ProviderReadError({ status: "missing_recording" });
    case 429: {
      const retryAfter = retryAfterMs(response);
      throw new ProviderReadError({
        status: "rate_limited",
        ...(retryAfter === undefined ? {} : { retryAfterMs: retryAfter }),
      });
    }
    default:
      throw new ProviderReadError({
        status:
          response.status >= 500 ? "temporary_failure" : "invalid_response",
      });
  }
}

/** Preserve integer tokens for named fields before JavaScript rounds the value. */
export function decodeProviderJson(
  body: string,
  exactFields: ReadonlySet<string>,
): unknown {
  try {
    return JSON.parse(
      body,
      (key: string, value: unknown, context?: { source?: string }) => {
        if (!exactFields.has(key) || typeof value !== "number") return value;
        return context?.source ?? value;
      },
    );
  } catch {
    throw new ProviderReadError({ status: "invalid_response" });
  }
}

const responseByteLimit = 2 * 1024 * 1024;

export async function readJson(
  response: Response,
  signal: AbortSignal,
  exactFields: ReadonlySet<string> = new Set(),
): Promise<unknown> {
  expectOk(response);
  if (
    !response.body ||
    Number(response.headers.get("content-length")) > responseByteLimit
  )
    throw new ProviderReadError({ status: "invalid_response" });
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let body = "";
  let bytes = 0;
  let completed = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > responseByteLimit)
        throw new ProviderReadError({ status: "invalid_response" });
      body += decoder.decode(part.value, { stream: true });
    }
    body += decoder.decode();
    completed = true;
  } catch (error) {
    if (error instanceof TypeError && !signal.aborted)
      throw new ProviderReadError({ status: "invalid_response" });
    throw error;
  } finally {
    if (!completed) await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  return decodeProviderJson(body, exactFields);
}

export async function getJson(
  transport: AuthorizedProviderTransport,
  url: URL,
  signal: AbortSignal,
  exactFields?: ReadonlySet<string>,
): Promise<unknown> {
  return readJson(
    await readResponse(transport, url, signal),
    signal,
    exactFields,
  );
}

const maxPageCount = 100;
const maxRows = 5_000;

export async function readCataloguePages(
  transport: AuthorizedProviderTransport,
  initial: URL,
  signal: AbortSignal,
  fields: {
    rows: "items" | "collection";
    next: "next" | "next_href";
    cursorParams: ReadonlySet<string>;
  },
): Promise<Record<string, unknown>[]> {
  const seen = new Set<string>();
  const rows: Record<string, unknown>[] = [];
  let next: URL | null = initial;
  while (next) {
    next.searchParams.sort();
    if (seen.size >= maxPageCount || seen.has(next.href))
      throw new ProviderReadError({ status: "invalid_response" });
    seen.add(next.href);

    const payload = object(await getJson(transport, next, signal));
    if (fields.next === "next" && !Object.hasOwn(payload, "next"))
      throw new ProviderReadError({ status: "invalid_response" });
    const values = payload[fields.rows];
    if (!Array.isArray(values) || rows.length + values.length > maxRows)
      throw new ProviderReadError({ status: "invalid_response" });
    rows.push(...values.map(object));

    const cursor = payload[fields.next];
    if (cursor == null) {
      next = null;
      continue;
    }
    if (typeof cursor !== "string" || cursor.length > 4_096)
      throw new ProviderReadError({ status: "invalid_response" });
    let cursorUrl: URL;
    try {
      cursorUrl = new URL(cursor, initial);
    } catch {
      throw new ProviderReadError({ status: "invalid_response" });
    }
    if (
      cursorUrl.origin !== initial.origin ||
      cursorUrl.pathname.replace(/%3a/gi, ":") !==
        initial.pathname.replace(/%3a/gi, ":") ||
      cursorUrl.username ||
      cursorUrl.password ||
      cursorUrl.hash ||
      [...cursorUrl.searchParams.keys()].some(
        (key) =>
          !initial.searchParams.has(key) && !fields.cursorParams.has(key),
      )
    )
      throw new ProviderReadError({ status: "invalid_response" });

    next = new URL(initial);
    for (const name of fields.cursorParams) {
      if (cursorUrl.searchParams.has(name)) {
        next.searchParams.delete(name);
        for (const value of cursorUrl.searchParams.getAll(name))
          next.searchParams.append(name, value);
      }
    }
  }
  return rows;
}
