import { createHash, randomBytes } from "node:crypto";
import {
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Post,
  Req,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import { acceptLocalOperatorInvitation } from "@endercharts/auth";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  API_CONTEXT,
  audit,
  mutate,
  parse,
  type ApiContext,
} from "../context.js";
import { ApiJsonBody } from "../openapi.js";

const issue = z.strictObject({
  email: z
    .email()
    .max(254)
    .transform((value) => value.toLowerCase())
    .refine((value) => value.endsWith(".test")),
  name: z.string().trim().min(1).max(120),
  role: z.enum(["moderator", "administrator"]),
});
const accept = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  password: z.string().min(12).max(128),
});

const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");

@ApiTags("Administration: invitations")
@ApiCookieAuth()
@Controller("api/v1/admin/users/invitations")
export class OperatorInvitationsController {
  constructor(@Inject(API_CONTEXT) private readonly context: ApiContext) {}

  @Get()
  async list(@Req() request: FastifyRequest) {
    await this.context.authorize(request, "users.read");
    return {
      enabled: !this.context.secure && !!this.context.operatorMail,
      items: await this.context.database.operatorInvitation.findMany({
        select: {
          id: true,
          email: true,
          name: true,
          role: true,
          createdAt: true,
          expiresAt: true,
          acceptedAt: true,
          revokedAt: true,
        },
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: 50,
      }),
    };
  }

  @Post()
  @ApiJsonBody(issue)
  async create(@Req() request: FastifyRequest, @Body() body: unknown) {
    await this.context.authorize(request, "users.manage");
    const send = this.context.operatorMail;
    if (this.context.secure || !send) throw new ServiceUnavailableException();
    const input = parse(issue, body);
    const token = randomBytes(32).toString("base64url");
    const invitation = await mutate(
      this.context,
      request,
      "users.manage",
      async (tx, actor) => {
        if (
          await tx.user.findUnique({
            where: { email: input.email },
            select: { id: true },
          })
        )
          throw new ConflictException();
        const now = new Date();
        await tx.operatorInvitation.updateMany({
          where: {
            email: input.email,
            acceptedAt: null,
            revokedAt: null,
            expiresAt: { gt: now },
          },
          data: { revokedAt: now },
        });
        const row = await tx.operatorInvitation.create({
          data: {
            ...input,
            issuedBy: actor.id,
            tokenDigest: digest(token),
            expiresAt: new Date(now.valueOf() + 24 * 60 * 60_000),
          },
          select: { id: true, expiresAt: true },
        });
        await audit(
          tx,
          actor.id,
          "identity.invitation_issued",
          "operator_invitation",
          row.id,
          { role: input.role },
        );
        return row;
      },
    );
    const url = new URL("/admin/accept-invitation", this.context.origin);
    url.hash = new URLSearchParams({ token }).toString();
    try {
      await send({
        type: "operator-invitation",
        email: input.email,
        url: url.href,
      });
    } catch {
      throw new ServiceUnavailableException();
    }
    return invitation;
  }
}

@ApiTags("Authentication")
@Controller("api/v1/invitations")
export class AcceptInvitationController {
  constructor(@Inject(API_CONTEXT) private readonly context: ApiContext) {}

  @Post("accept")
  @ApiJsonBody(accept)
  async create(@Body() body: unknown) {
    if (this.context.secure || !this.context.operatorMail)
      throw new NotFoundException();
    const { token, password } = parse(accept, body);
    const accepted = await acceptLocalOperatorInvitation(
      this.context.database,
      {
        tokenDigest: digest(token),
        password,
      },
    );
    if (!accepted) throw new NotFoundException();
    return { status: "accepted" };
  }
}
