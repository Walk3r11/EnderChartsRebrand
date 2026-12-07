import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import {
  isRecentPrincipal,
  principalForSession,
  type Identity,
  type Permission,
  type Principal,
} from "@endercharts/auth";
import type { DatabaseClient } from "@endercharts/database";
import type { FastifyRequest } from "fastify";
import { z } from "zod";

export const API_CONTEXT = Symbol("EnderCharts API context");

type RequestHeaders = Pick<FastifyRequest, "headers">;
export type AuthorizationDatabase = Pick<
  DatabaseClient,
  | "session"
  | "user"
  | "userRole"
  | "userPermission"
  | "$queryRaw"
  | "$executeRaw"
>;
export type ApiTransaction = Parameters<
  Parameters<DatabaseClient["$transaction"]>[0]
>[0];

export interface ApiContext {
  database: DatabaseClient;
  dataset: "authorized" | "fixture";
  origin: string;
  secure: boolean;
  identity: Identity;
  operatorMail?: (mail: {
    type: "operator-invitation";
    email: string;
    url: string;
  }) => Promise<void>;
  authorize(
    request: RequestHeaders,
    permission: Permission,
  ): Promise<Principal>;
  recheck(
    principal: Principal,
    permission: Permission,
  ): (tx: AuthorizationDatabase) => Promise<void>;
}

const recent = new Set<Permission>([
  "roles.manage",
  "users.manage",
  "charts.publish",
  "charts.correct",
  "sources.manage",
  "observations.correct",
]);

export function requirePermission(
  principal: Principal | null,
  permission: Permission,
): Principal {
  if (!principal) throw new UnauthorizedException();
  if (!principal.permissions.includes(permission))
    throw new ForbiddenException();
  if (recent.has(permission)) requireRecent(principal);
  return principal;
}

export function requireRecent(principal: Principal): void {
  if (!isRecentPrincipal(principal)) {
    if (principal.staffProof) throw new ForbiddenException("step_up_required");
    throw new ForbiddenException();
  }
}

export function requestHeaders(input: FastifyRequest["headers"]): Headers {
  const headers = new Headers();
  for (const name of [
    "cookie",
    "origin",
    "content-type",
    "referer",
    "sec-fetch-site",
    "sec-fetch-mode",
    "sec-fetch-dest",
  ] as const) {
    const value = input[name];
    if (typeof value === "string") headers.set(name, value);
  }
  return headers;
}

export function createApiContext(
  options: Omit<ApiContext, "authorize" | "recheck">,
): ApiContext {
  return {
    ...options,
    async authorize(request, permission) {
      return requirePermission(
        await options.identity.principal(requestHeaders(request.headers)),
        permission,
      );
    },
    recheck(principal, permission) {
      return async (tx) => {
        requirePermission(
          await principalForSession(tx, principal.id, principal.sessionId, {
            required: options.identity.staffMfa === true,
            proof: principal.staffProof,
          }),
          permission,
        );
      };
    },
  };
}

export function parse<T extends z.ZodType>(
  schema: T,
  input: unknown,
): z.output<T> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) throw new BadRequestException("Invalid request fields");
  return parsed.data;
}

export const uuid = z.uuid();
export const id = uuid;
export const slug = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const date = z.iso.date();
export const dateTime = z.iso.datetime({ offset: true });
export const name = z.string().trim().min(1).max(160);
export const pageQuery = z.strictObject({
  limit: z
    .string()
    .regex(/^[1-9][0-9]?$/)
    .transform(Number)
    .pipe(z.number().int().max(50))
    .optional(),
  offset: z
    .string()
    .regex(/^(0|[1-9][0-9]{0,3})$/)
    .transform(Number)
    .optional(),
});

export function page<T>(items: T[], limit: number, offset: number) {
  return {
    items: items.slice(0, limit),
    nextOffset:
      items.length > limit && offset + limit <= 9_999 ? offset + limit : null,
  };
}

export function found<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new NotFoundException();
  return value;
}

export async function mutate<Result>(
  context: ApiContext,
  request: RequestHeaders,
  permission: Permission,
  work: (tx: ApiTransaction, actor: Principal) => Promise<Result>,
): Promise<Result> {
  const actor = await context.authorize(request, permission);
  try {
    return await context.database.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(524530003::bigint)`;
        await context.recheck(actor, permission)(tx);
        return work(tx, actor);
      },
      { timeout: 15_000 },
    );
  } catch (error) {
    const data = error as {
      code?: string;
      meta?: {
        code?: string;
        driverAdapterError?: { cause?: { originalCode?: string } };
      };
    };
    const sqlstate =
      data.meta?.code ?? data.meta?.driverAdapterError?.cause?.originalCode;
    if (data.code === "P2025") throw new NotFoundException();
    if (
      ["P2002", "P2003", "P2004"].includes(data.code ?? "") ||
      ["23505", "23503", "23514", "23P01", "55000"].includes(sqlstate ?? "")
    ) {
      throw new ConflictException(
        "The change conflicts with existing records or policy",
      );
    }
    throw error;
  }
}

export async function audit(
  tx: ApiTransaction,
  actorId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, string | boolean | null> = {},
) {
  await tx.adminAuditEvent.create({
    data: { actorId, action, entityType, entityId, details },
  });
}
