import { applyDecorators } from "@nestjs/common";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
  ApiBody,
  ApiQuery,
  ApiResponse,
  DocumentBuilder,
  SwaggerModule,
  type OperationObject,
  type RequestBodyObject,
  type SchemaObject,
} from "@nestjs/swagger";
import { z } from "zod";

function schema(value: z.ZodType): SchemaObject {
  // Zod declares its supported targets under one JSON Schema type.
  return z.toJSONSchema(value, {
    target: "openapi-3.0",
    io: "input",
  }) as SchemaObject;
}

export function ApiJsonBody(value: z.ZodType) {
  return ApiBody({ schema: schema(value) });
}

export function ApiCachedResponse(value: z.ZodType) {
  return applyDecorators(
    ApiResponse({
      status: 200,
      description: "Current published representation",
      schema: schema(value),
      headers: { ETag: { schema: { type: "string" } } },
    }),
    ApiResponse({
      status: 304,
      description: "Published representation unchanged",
    }),
  );
}

export function ApiPublicResponse(value: z.ZodType) {
  return ApiResponse({
    status: 200,
    description: "Published catalogue data",
    schema: schema(value),
  });
}

export function ApiOffsetPage() {
  return applyDecorators(
    ApiQuery({
      name: "limit",
      required: false,
      schema: { type: "integer", minimum: 1, maximum: 50, default: 20 },
    }),
    ApiQuery({
      name: "offset",
      required: false,
      schema: { type: "integer", minimum: 0, maximum: 9999, default: 0 },
    }),
  );
}

const statusOk = z.strictObject({ status: z.literal(true) });
const authUser = z.strictObject({
  user: z.strictObject({
    id: z.string(),
    email: z.email(),
    name: z.string(),
    emailVerified: z.literal(true),
  }),
});
const restFailure = z.strictObject({
  statusCode: z.number().int(),
  message: z.string(),
});
const authFailure = z.strictObject({
  error: z.strictObject({ code: z.string(), message: z.string() }),
});

const failureDescriptions = {
  400: "Invalid request",
  401: "Authentication required or invalid credentials",
  403: "Permission or request origin denied",
  404: "Resource not found or unavailable to the caller",
  409: "Request conflicts with current state",
  413: "Request body exceeds 64 KiB",
  415: "Unsupported content type",
  422: "Operation did not pass publication checks",
  428: "A recent staff factor verification is required",
  429: "Too many requests",
  503: "Service unavailable",
};

type FailureStatus = keyof typeof failureDescriptions;

function failure(status: FailureStatus, auth = false) {
  return {
    description: failureDescriptions[status],
    content: {
      "application/json": {
        schema: auth
          ? { oneOf: [schema(authFailure), schema(restFailure)] }
          : schema(restFailure),
      },
    },
  };
}

function jsonBody(value: z.ZodType): RequestBodyObject {
  return {
    required: true,
    content: { "application/json": { schema: schema(value) } },
  };
}

function authOperation(
  summary: string,
  options: {
    request?: z.ZodType;
    response?: z.ZodType;
    errors: FailureStatus[];
    session?: boolean;
    origin?: boolean;
  },
): OperationObject {
  return {
    summary,
    tags: ["Authentication"],
    ...(options.request ? { requestBody: jsonBody(options.request) } : {}),
    ...(options.session ? { security: [{ cookie: [] }] } : {}),
    ...(options.origin ? { parameters: [originHeader] } : {}),
    responses: {
      200: {
        description: "Completed",
        content: {
          "application/json": { schema: schema(options.response ?? statusOk) },
        },
      },
      ...Object.fromEntries(
        options.errors.map((status) => [status, failure(status, true)]),
      ),
    },
  };
}

const originHeader = {
  in: "header",
  name: "Origin",
  required: true,
  description: "The configured canonical web origin. Browsers supply it.",
  schema: { type: "string" },
} as const;

const authWriteErrors = [400, 403, 413, 415, 429, 503] as const;
const password = z.string().meta({ format: "password", writeOnly: true });
const callbackURL = z
  .string()
  .meta({ description: "A callback at the canonical web origin." })
  .optional();

export function createOpenApi(app: NestFastifyApplication) {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle("EnderCharts API")
      .setVersion("1")
      .setDescription(
        "Public catalogue and chart reads, operator authentication, and session-protected management.",
      )
      .addCookieAuth("better-auth.session_token")
      .build(),
  );

  for (const [path, item] of Object.entries(document.paths)) {
    if (!path.startsWith("/api/v1/")) continue;
    for (const method of ["get", "post", "patch", "put", "delete"] as const) {
      const operation = item[method];
      if (!operation) continue;
      const statuses: FailureStatus[] = [400, 429];
      if (operation.security?.length) statuses.push(401, 403);
      if (path.includes("{")) statuses.push(404);
      if (method !== "get") {
        operation.parameters = [...(operation.parameters ?? []), originHeader];
        statuses.push(409, 413, 415, 428);
      }
      if (path.endsWith("/publish") || path.endsWith("/correct"))
        statuses.push(422);
      for (const status of new Set(statuses))
        operation.responses[status] ??= failure(status);
    }
  }

  const signIn = authOperation("Sign in with email and password", {
    request: z.object({
      email: z.email(),
      password,
      callbackURL,
      rememberMe: z.boolean().optional(),
    }),
    response: authUser.extend({ staffMfaRequired: z.literal(true).optional() }),
    errors: [401, 403, 413, 415, 429],
    origin: true,
  });
  document.paths["/api/auth/sign-in/email"] = { post: signIn };
  document.paths["/api/auth/get-session"] = {
    get: authOperation("Read the current session user", {
      response: authUser.nullable(),
      errors: [403, 429, 503],
    }),
  };
  document.paths["/api/auth/staff/status"] = {
    get: authOperation("Read the current session's staff verification state", {
      response: z.strictObject({
        required: z.boolean(),
        enrolled: z.boolean(),
        verified: z.boolean(),
        recent: z.boolean(),
      }),
      errors: [401, 403, 429, 503],
      session: true,
    }),
  };
  document.paths["/api/auth/staff/verify"] = {
    post: authOperation(
      "Verify an authenticator or single-use recovery code for this session",
      {
        request: z.strictObject({
          code: z
            .string()
            .regex(/^(?:[0-9]{6}|[A-Za-z0-9_-]{24})$/)
            .meta({ writeOnly: true }),
        }),
        errors: [400, 401, 403, 413, 415, 429, 503],
        session: true,
        origin: true,
      },
    ),
  };
  for (const [path, summary] of [
    ["sign-out", "Revoke the current session"],
    ["revoke-sessions", "Revoke the account's sessions"],
    ["revoke-other-sessions", "Revoke the account's other sessions"],
  ] as const) {
    document.paths[`/api/auth/${path}`] = {
      post: authOperation(summary, {
        errors: [...authWriteErrors],
        session: true,
        origin: true,
      }),
    };
  }
  document.paths["/api/auth/send-verification-email"] = {
    post: authOperation("Request a verification email", {
      request: z.object({ email: z.email(), callbackURL }),
      errors: [403, 413, 415, 429],
      origin: true,
    }),
  };
  const verifyEmail = authOperation("Verify an email token", {
    errors: [400, 403, 429, 503],
  });
  verifyEmail.parameters = [
    { in: "query", name: "token", required: true, schema: { type: "string" } },
    { in: "query", name: "callbackURL", schema: schema(callbackURL) },
  ];
  document.paths["/api/auth/verify-email"] = { get: verifyEmail };
  document.paths["/api/auth/request-password-reset"] = {
    post: authOperation("Request password recovery", {
      request: z.object({ email: z.email(), redirectTo: callbackURL }),
      errors: [403, 413, 415, 429],
      origin: true,
    }),
  };
  document.paths["/api/auth/reset-password"] = {
    post: authOperation("Exchange a valid recovery token", {
      request: z.strictObject({
        token: z.string().min(1).meta({ writeOnly: true }),
        newPassword: password.min(12).max(128),
      }),
      errors: [...authWriteErrors],
      origin: true,
    }),
  };
  return document;
}
