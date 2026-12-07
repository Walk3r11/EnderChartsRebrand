import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { ApiCookieAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import {
  explicitPermissions,
  isRole,
  permissionsFor,
  roles,
  staffRoles,
} from "@endercharts/auth";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  API_CONTEXT,
  audit,
  found,
  id,
  mutate,
  page,
  pageQuery,
  parse,
  requireRecent,
  type ApiContext,
} from "./context.js";
import { ApiJsonBody, ApiOffsetPage } from "./openapi.js";

const userStatus = z.strictObject({ disabled: z.boolean() });
const roleChanges = z.strictObject({
  roles: z.array(z.enum(roles)).min(1).max(roles.length),
  grants: z.array(z.enum(explicitPermissions)).max(explicitPermissions.length),
});
const ownership = z.strictObject({ owned: z.boolean() });
const privacyRequest = z.strictObject({ type: z.enum(["export", "deletion"]) });
const privacyDecision = z.strictObject({
  decision: z.enum(["approve", "decline"]),
});
const sessionId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const privacyRequestFields = {
  id: true,
  kind: true,
  status: true,
  requestedAt: true,
  decidedAt: true,
} as const;
const userFields = {
  id: true,
  name: true,
  email: true,
  emailVerified: true,
  disabledAt: true,
  createdAt: true,
  roles: { select: { role: true }, orderBy: { role: "asc" as const } },
  permissions: {
    select: { permission: true },
    orderBy: { permission: "asc" as const },
  },
} as const;

@ApiTags("Account")
@ApiCookieAuth()
@Controller("api/v1/me")
export class AccountController {
  constructor(@Inject(API_CONTEXT) private readonly context: ApiContext) {}

  @Get()
  @ApiOperation({
    summary: "Read only the current user's profile and capabilities",
  })
  async profile(@Req() req: FastifyRequest) {
    const { id, email, name, roles, permissions } =
      await this.context.authorize(req, "account.self");
    return { id, email, name, roles, permissions };
  }

  @Post("sessions/revoke")
  @ApiOperation({
    summary: "Revoke all sessions belonging to the current account",
  })
  async revoke(@Req() req: FastifyRequest) {
    return mutate(this.context, req, "account.self", async (tx, actor) => {
      await tx.session.deleteMany({ where: { userId: actor.id } });
      await audit(tx, actor.id, "identity.sessions_revoke", "user", actor.id);
      return { revoked: true };
    });
  }

  @Get("sessions")
  async sessions(@Req() req: FastifyRequest) {
    const actor = await this.context.authorize(req, "account.self");
    const sessions = await this.context.database.session.findMany({
      where: { userId: actor.id, expiresAt: { gt: new Date() } },
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      select: { id: true, createdAt: true, expiresAt: true },
      take: 50,
    });
    return {
      items: sessions.map((session) => ({
        ...session,
        current: session.id === actor.sessionId,
      })),
    };
  }

  @Delete("sessions/:id")
  async revokeSession(@Req() req: FastifyRequest, @Param("id") key: string) {
    return mutate(this.context, req, "account.self", async (tx, actor) => {
      const session = parse(sessionId, key);
      const changed = await tx.session.deleteMany({
        where: { id: session, userId: actor.id },
      });
      if (changed.count)
        await audit(tx, actor.id, "identity.session_revoked", "user", actor.id);
      return { revoked: true };
    });
  }

  @Post("data-requests")
  @ApiJsonBody(privacyRequest)
  @ApiOperation({
    summary: "Record a first-party data export or deletion request for review",
  })
  async privacy(@Req() req: FastifyRequest, @Body() body: unknown) {
    return mutate(this.context, req, "account.self", async (tx, actor) => {
      requireRecent(actor);
      const { type } = parse(privacyRequest, body);
      const pending = await tx.accountDataRequest.findFirst({
        where: { userId: actor.id, kind: type, status: "pending" },
        select: privacyRequestFields,
      });
      if (pending) return { status: "recorded", type };
      const record = await tx.accountDataRequest.create({
        data: { userId: actor.id, kind: type, status: "pending" },
        select: privacyRequestFields,
      });
      await audit(tx, actor.id, `privacy.request.${type}`, "user", actor.id, {
        requestId: record.id,
      });
      return { status: "recorded", type };
    });
  }

  @Get("data-requests")
  async privacyRequests(@Req() req: FastifyRequest) {
    const actor = await this.context.authorize(req, "account.self");
    return {
      items: await this.context.database.accountDataRequest.findMany({
        where: { userId: actor.id },
        select: privacyRequestFields,
        orderBy: [{ requestedAt: "desc" }, { id: "asc" }],
        take: 50,
      }),
    };
  }

  @Get("data-requests/:id/export")
  async privacyExport(@Req() req: FastifyRequest, @Param("id") key: string) {
    return mutate(this.context, req, "account.self", async (tx, actor) => {
      requireRecent(actor);
      const request = found(
        await tx.accountDataRequest.findFirst({
          where: {
            id: parse(id, key),
            userId: actor.id,
            kind: "export",
            status: "approved",
            decidedAt: { gt: new Date(Date.now() - 24 * 60 * 60_000) },
          },
          select: { id: true },
        }),
      );
      const account = found(
        await tx.user.findUnique({
          where: { id: actor.id },
          select: {
            id: true,
            email: true,
            name: true,
            emailVerified: true,
            createdAt: true,
            updatedAt: true,
            ownerships: {
              select: { artistId: true, grantedAt: true },
              orderBy: { artistId: "asc" },
            },
            accounts: {
              select: { providerId: true, createdAt: true },
              orderBy: { providerId: "asc" },
            },
          },
        }),
      );
      await audit(
        tx,
        actor.id,
        "privacy.export_accessed",
        "account_data_request",
        request.id,
      );
      return {
        generatedAt: new Date(),
        account,
        roles: actor.roles,
        permissions: actor.permissions,
      };
    });
  }
}

@ApiTags("Administration: accounts")
@ApiCookieAuth()
@Controller("api/v1/admin/users")
export class UserAdminController {
  constructor(@Inject(API_CONTEXT) private readonly context: ApiContext) {}

  @Get()
  @ApiOffsetPage()
  @ApiOperation({ summary: "List protected account metadata" })
  async list(@Req() req: FastifyRequest, @Query() query: unknown) {
    await this.context.authorize(req, "users.read");
    const { limit = 20, offset = 0 } = parse(pageQuery, query);
    const users = await this.context.database.user.findMany({
      select: userFields,
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: limit + 1,
      skip: offset,
    });
    return page(
      users.map(({ roles, permissions, ...user }) => ({
        ...user,
        roles: roles.map(({ role }) => role).filter(isRole),
        grants: permissions.map(({ permission }) => permission),
      })),
      limit,
      offset,
    );
  }

  @Get("data-requests")
  async privacyQueue(@Req() req: FastifyRequest, @Query() query: unknown) {
    await this.context.authorize(req, "users.read");
    const { limit = 20, offset = 0 } = parse(pageQuery, query);
    const items = await this.context.database.accountDataRequest.findMany({
      where: { status: "pending" },
      select: {
        ...privacyRequestFields,
        user: { select: { id: true, email: true, name: true } },
      },
      orderBy: [{ requestedAt: "asc" }, { id: "asc" }],
      skip: offset,
      take: limit + 1,
    });
    return page(items, limit, offset);
  }

  @Post("data-requests/:id/decision")
  @ApiJsonBody(privacyDecision)
  async decidePrivacy(
    @Req() req: FastifyRequest,
    @Param("id") key: string,
    @Body() body: unknown,
  ) {
    return mutate(this.context, req, "users.manage", async (tx, actor) => {
      const request = found(
        await tx.accountDataRequest.findFirst({
          where: { id: parse(id, key), status: "pending" },
          select: { id: true, kind: true, userId: true },
        }),
      );
      if (request.userId === actor.id) throw new ForbiddenException();
      const { decision } = parse(privacyDecision, body);
      if (request.kind === "deletion" && decision === "approve") {
        const [result] = await tx.$queryRaw<{ completed: boolean }[]>`
          SELECT public.complete_account_erasure(${request.id}::uuid, ${actor.id}) AS completed
        `;
        if (!result?.completed) throw new ConflictException();
        return { status: "completed" };
      }
      const status = decision === "approve" ? "approved" : "declined";
      await tx.accountDataRequest.update({
        where: { id: request.id },
        data: { status, decidedAt: new Date(), decidedBy: actor.id },
      });
      await audit(
        tx,
        actor.id,
        `privacy.request.${status}`,
        "account_data_request",
        request.id,
      );
      return { status };
    });
  }

  @Patch(":id")
  @ApiJsonBody(userStatus)
  @ApiOperation({
    summary: "Disable or enable an account and revoke disabled sessions",
  })
  async status(
    @Req() req: FastifyRequest,
    @Param("id") key: string,
    @Body() body: unknown,
  ) {
    return mutate(this.context, req, "users.manage", async (tx, actor) => {
      const userId = parse(id, key);
      const { disabled } = parse(userStatus, body);
      if (actor.id === userId) throw new ForbiddenException();
      const user = found(
        await tx.user.findUnique({
          where: { id: userId },
          select: { disabledAt: true },
        }),
      );
      if (Boolean(user.disabledAt) !== disabled) {
        await tx.user.update({
          where: { id: userId },
          data: { disabledAt: disabled ? new Date() : null },
        });
        if (disabled) await tx.session.deleteMany({ where: { userId } });
        await audit(tx, actor.id, "identity.status", "user", userId, {
          disabled,
        });
      }
      return { id: userId, disabled };
    });
  }

  @Put(":id/roles")
  @ApiJsonBody(roleChanges)
  @ApiOperation({
    summary: "Replace assigned roles and explicit publication grants",
  })
  async roles(
    @Req() req: FastifyRequest,
    @Param("id") key: string,
    @Body() body: unknown,
  ) {
    return mutate(this.context, req, "roles.manage", async (tx, actor) => {
      const userId = parse(id, key);
      if (userId === actor.id) throw new ForbiddenException();
      const changes = parse(roleChanges, body);
      const assigned = [...new Set(changes.roles)].sort();
      const grants = [...new Set(changes.grants)].sort();
      if (
        assigned.length !== changes.roles.length ||
        grants.length !== changes.grants.length ||
        (grants.length > 0 &&
          !assigned.includes("administrator") &&
          !assigned.includes("super_administrator"))
      ) {
        throw new BadRequestException("Incompatible access assignments");
      }
      const user = found(
        await tx.user.findUnique({
          where: { id: userId },
          select: {
            emailVerified: true,
            disabledAt: true,
            roles: { select: { role: true } },
            permissions: { select: { permission: true } },
          },
        }),
      );
      if (
        assigned.some((role) => staffRoles.includes(role)) &&
        (!user.emailVerified || user.disabledAt)
      )
        throw new ConflictException(
          "A privileged account must be enabled and verified",
        );
      const previousRoles = user.roles.map(({ role }) => role);
      const previousGrants = user.permissions.map(
        ({ permission }) => permission,
      );
      await tx.userRole.createMany({
        data: assigned
          .filter((role) => !previousRoles.includes(role))
          .map((role) => ({ userId, role, grantedBy: actor.id })),
      });
      await tx.userRole.deleteMany({
        where: { userId, role: { notIn: assigned } },
      });
      await tx.userPermission.createMany({
        data: grants
          .filter((permission) => !previousGrants.includes(permission))
          .map((permission) => ({ userId, permission, grantedBy: actor.id })),
      });
      await tx.userPermission.deleteMany({
        where: { userId, permission: { notIn: grants } },
      });
      if (
        previousRoles.slice().sort().join(",") !== assigned.join(",") ||
        previousGrants.slice().sort().join(",") !== grants.join(",")
      ) {
        await tx.session.deleteMany({ where: { userId } });
        await audit(tx, actor.id, "identity.permissions", "user", userId, {
          previousRoles: previousRoles.sort().join(","),
          previousGrants: previousGrants.sort().join(","),
          roles: assigned.join(","),
          grants: grants.join(","),
        });
      }
      return {
        id: userId,
        roles: assigned,
        grants,
        permissions: permissionsFor(assigned, grants),
      };
    });
  }

  @Put(":id/artist-ownership/:artistId")
  @ApiJsonBody(ownership)
  @ApiOperation({
    summary: "Grant or revoke a verified artist account's resource ownership",
  })
  async ownership(
    @Req() req: FastifyRequest,
    @Param("id") key: string,
    @Param("artistId") subject: string,
    @Body() body: unknown,
  ) {
    return mutate(this.context, req, "roles.manage", async (tx, actor) => {
      const userId = parse(id, key);
      const artistId = parse(id, subject);
      if (userId === actor.id) throw new ForbiddenException();
      const { owned } = parse(ownership, body);
      const target = found(
        await tx.user.findUnique({
          where: { id: userId },
          select: {
            disabledAt: true,
            emailVerified: true,
            roles: { select: { role: true } },
          },
        }),
      );
      found(
        await tx.artist.findUnique({
          where: { id: artistId },
          select: { id: true },
        }),
      );
      if (
        owned &&
        (target.disabledAt ||
          !target.emailVerified ||
          !target.roles.some(({ role }) => role === "artist"))
      ) {
        throw new ConflictException(
          "Ownership requires an enabled, verified artist account",
        );
      }
      const where = { userId, artistId };
      const changed = owned
        ? await tx.artistOwnership.createMany({
            data: [{ ...where, grantedBy: actor.id }],
            skipDuplicates: true,
          })
        : await tx.artistOwnership.deleteMany({ where });
      if (changed.count > 0)
        await audit(
          tx,
          actor.id,
          "identity.artist_ownership",
          "artist",
          artistId,
          { owned, userId },
        );
      return { userId, artistId, owned };
    });
  }
}
