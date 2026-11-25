import {
  Catch,
  HttpException,
  type ArgumentsHost,
  type ExceptionFilter,
} from "@nestjs/common";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import type { FastifyInstance, FastifyReply } from "fastify";
import type { ApiContext } from "./context.js";
import { requestHeaders } from "./context.js";

const messages: Record<number, string> = {
  400: "Invalid request",
  401: "Authentication required",
  403: "Access denied",
  404: "Resource not found",
  409: "Request conflicts with current state",
  413: "Request body is too large",
  415: "Unsupported content type",
  422: "Operation did not pass validation",
  429: "Too many requests",
  503: "Service unavailable",
};
function report(reply: FastifyReply, status: number) {
  return reply.code(status).send({
    statusCode: status,
    message: messages[status] ?? "Internal server error",
  });
}

@Catch()
class ApiErrors implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    if (reply.sent) return;
    const native = exception as { statusCode?: number };
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : [400, 413, 415, 429].includes(native?.statusCode ?? 0)
          ? native.statusCode!
          : 500;
    report(reply, status);
  }
}

function configureRequestPolicy(
  adapter: FastifyInstance,
  context: ApiContext,
): void {
  const limits = new Map<string, { started: number; used: number }>();
  let lastSweep = 0;
  adapter.addHook("onRequest", async (request, reply) => {
    const route = request.url.split("?")[0] ?? "";
    if (!route.startsWith("/api/")) return;
    const read = request.method === "GET" || request.method === "HEAD";
    if (
      (!read || route.startsWith("/api/auth/")) &&
      (request.headers.origin !== undefined || !read) &&
      request.headers.origin !== context.origin
    ) {
      return report(reply, 403);
    }
    const now = Date.now();
    if (now - lastSweep > 60_000) {
      for (const [key, value] of limits)
        if (now - value.started >= 60_000) limits.delete(key);
      lastSweep = now;
    }
    const category = route.startsWith("/api/auth/")
      ? "auth"
      : read
        ? "read"
        : "write";
    const key = `${category}:${request.ip}`;
    let slot = limits.get(key);
    if (!slot || now - slot.started >= 60_000) {
      if (!slot && limits.size >= 10_000) return report(reply, 429);
      slot = { started: now, used: 0 };
      limits.set(key, slot);
    }
    const cap = category === "read" ? 300 : category === "auth" ? 90 : 120;
    if (++slot.used > cap) {
      reply.header(
        "Retry-After",
        String(Math.max(1, Math.ceil((slot.started + 60_000 - now) / 1000))),
      );
      return report(reply, 429);
    }
  });

  adapter.addHook("onSend", async (request, reply, payload) => {
    if (request.url.startsWith("/api/")) {
      reply.header("X-Content-Type-Options", "nosniff");
      reply.header("X-Frame-Options", "DENY");
      reply.header("Referrer-Policy", "no-referrer");
      reply.header(
        "Content-Security-Policy",
        "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
      );
      if (context.secure)
        reply.header("Strict-Transport-Security", "max-age=31536000");
      if (
        !reply.hasHeader("cache-control") ||
        /^(?:\/api\/auth|\/api\/v1\/(?:admin|me|artist)(?:\/|$))/.test(
          request.url,
        ) ||
        reply.statusCode >= 400
      )
        reply.header("Cache-Control", "private, no-store");
    }
    return payload;
  });
}

export function configureApiTransport(
  app: NestFastifyApplication,
  context: ApiContext,
): void {
  const adapter: FastifyInstance = app.getHttpAdapter().getInstance();
  app.useGlobalFilters(new ApiErrors());
  configureRequestPolicy(adapter, context);
  adapter.route({
    method: ["GET", "POST"],
    url: "/api/auth/*",
    handler: async (request, reply) => {
      try {
        const url = new URL(request.url, context.origin);
        if (
          url.origin !== context.origin ||
          !url.pathname.startsWith("/api/auth/")
        )
          return report(reply, 400);
        const headers = requestHeaders(request.headers);
        headers.set("x-endercharts-client-ip", request.ip);
        const body =
          request.method === "POST" && request.body !== undefined
            ? JSON.stringify(request.body)
            : undefined;
        if (
          body !== undefined &&
          !headers
            .get("content-type")
            ?.toLowerCase()
            .startsWith("application/json")
        )
          return report(reply, 415);
        const response = await context.identity.handler(
          new Request(url, {
            method: request.method,
            headers,
            ...(body === undefined ? {} : { body }),
          }),
        );
        reply.code(response.status);
        const cookies = response.headers.getSetCookie();
        if (cookies.length) reply.header("Set-Cookie", cookies);
        for (const key of ["content-type", "location", "retry-after"]) {
          const value = response.headers.get(key);
          if (value) reply.header(key, value);
        }
        return reply.send(response.body ? await response.text() : undefined);
      } catch {
        return report(reply, 500);
      }
    },
  });

  if (!context.secure) {
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle("EnderCharts API")
        .setVersion("1")
        .addCookieAuth("better-auth.session_token")
        .build(),
    );
    for (const [path, method, summary] of [
      ["/api/auth/sign-in/email", "post", "Sign in with email and password"],
      ["/api/auth/get-session", "get", "Read the current session user"],
      ["/api/auth/sign-out", "post", "Revoke the current session"],
      ["/api/auth/request-password-reset", "post", "Request password recovery"],
      ["/api/auth/reset-password", "post", "Exchange a valid recovery token"],
      ["/api/auth/verify-email", "get", "Verify an email token"],
      [
        "/api/auth/send-verification-email",
        "post",
        "Request a verification email",
      ],
    ] as const) {
      document.paths[path] = {
        [method]: {
          summary,
          responses: {
            "200": { description: "Completed" },
            "400": { description: "Invalid request" },
          },
        },
      };
    }
    adapter.get("/api/v1/openapi.json", async () => document);
  }
}
