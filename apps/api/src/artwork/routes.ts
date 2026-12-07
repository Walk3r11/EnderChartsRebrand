import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Param,
  Post,
  Query,
  Req,
  Res,
  ServiceUnavailableException,
  UnsupportedMediaTypeException,
} from "@nestjs/common";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { parse, uuid } from "../context.js";
import { ARTWORK_SERVICE, ArtworkService } from "./service.js";

const target = z.strictObject({
  kind: z.enum(["artist", "track", "release", "release-family"]),
  id: uuid,
  slot: z.enum(["photo", "banner", "cover"]),
});
const compatibleSlot = ({ kind, slot }: z.output<typeof target>) =>
  (kind === "artist" && slot !== "cover") ||
  (kind !== "artist" && slot === "cover");
const targetQuery = target.refine(compatibleSlot);

const fraction = z
  .string()
  .regex(/^(?:0|1)(?:\.\d{1,8})?$/)
  .transform(Number)
  .pipe(z.number().min(0).max(1));
const cropQuery = target
  .extend({
    x: fraction.optional(),
    y: fraction.optional(),
    w: fraction.optional(),
    h: fraction.optional(),
  })
  .refine(compatibleSlot)
  .refine(
    ({ x, y, w, h }) =>
      [x, y, w, h].every((value) => value === undefined) ||
      [x, y, w, h].every((value) => value !== undefined),
  );

const variants = z.strictObject({
  id: uuid,
  width: z
    .enum(["320", "640", "1280"])
    .transform((width) => Number(width) as 320 | 640 | 1280),
  format: z.enum(["webp", "avif"]),
});
const confirmation = z.strictObject({ confirmed: z.literal(true) });
const approval = confirmation.extend({
  rightsRef: z
    .string()
    .trim()
    .min(3)
    .max(500)
    .refine((reference) =>
      Array.from(reference).every((character) => {
        const code = character.charCodeAt(0);
        return code >= 32 && code !== 127;
      }),
    ),
});

@Controller("api/v1/admin/artwork")
export class ArtworkAdminController {
  constructor(
    @Inject(ARTWORK_SERVICE) private readonly service: ArtworkService,
  ) {}

  @Get()
  list(@Req() request: FastifyRequest, @Query() query: unknown) {
    return this.service.list(request, parse(targetQuery, query));
  }

  @Post(":id/approve")
  @HttpCode(200)
  approve(
    @Req() request: FastifyRequest,
    @Param("id") id: unknown,
    @Body() body: unknown,
  ) {
    const { rightsRef } = parse(approval, body);
    return this.service.approve(
      request,
      parse(uuid, id).toLowerCase(),
      rightsRef,
    );
  }

  @Delete(":id")
  @HttpCode(204)
  async remove(
    @Req() request: FastifyRequest,
    @Param("id") id: unknown,
    @Body() body: unknown,
  ) {
    parse(confirmation, body);
    await this.service.remove(request, parse(uuid, id).toLowerCase());
  }

  @Post("cleanup")
  @HttpCode(200)
  cleanup(@Req() request: FastifyRequest, @Body() body: unknown) {
    parse(confirmation, body);
    return this.service.requestCleanup(request);
  }

  @Get(":id/preview/:width/:format")
  async preview(
    @Req() request: FastifyRequest,
    @Param() params: unknown,
    @Res() reply: FastifyReply,
  ) {
    const { id, width, format } = parse(variants, params);
    const bytes = await this.service.preview(
      request,
      id.toLowerCase(),
      width,
      format,
    );
    return reply
      .header("Cache-Control", "private, no-store")
      .type("image/" + format)
      .send(bytes);
  }
}

@Controller("api/v1/artwork")
export class ArtworkPublicController {
  constructor(
    @Inject(ARTWORK_SERVICE) private readonly service: ArtworkService,
  ) {}

  @Get(":id/:width/:format")
  async variant(
    @Req() request: FastifyRequest,
    @Param() params: unknown,
    @Res() reply: FastifyReply,
  ) {
    const { id, width, format } = parse(variants, params);
    const bytes = await this.service.publicVariant(
      id.toLowerCase(),
      width,
      format,
    );
    const etag = '"' + id.toLowerCase() + "-" + width + "-" + format + '"';
    reply
      .header("ETag", etag)
      .header("Cache-Control", "public, max-age=0, must-revalidate");
    const validators = request.headers["if-none-match"]
      ?.split(",")
      .map((value) => value.trim().replace(/^W\//, ""));
    if (validators?.includes(etag) || validators?.includes("*"))
      return reply.code(304).send();
    return reply.type("image/" + format).send(bytes);
  }
}

const uploadMime = "application/octet-stream";
const errorMessages: Record<number, string> = {
  400: "Invalid request",
  401: "Authentication required",
  403: "Access denied",
  404: "Resource not found",
  409: "Request conflicts with current state",
  413: "Request body is too large",
  415: "Unsupported content type",
  422: "Operation did not pass validation",
  503: "Service unavailable",
};

export function registerArtworkUpload(
  adapter: FastifyInstance,
  service: ArtworkService,
) {
  let admitted: FastifyRequest | undefined;
  function release(request: FastifyRequest) {
    if (admitted === request) admitted = undefined;
  }
  void adapter.register(async (scope) => {
    scope.setErrorHandler((error, _request, reply) => {
      const status =
        error instanceof HttpException
          ? error.getStatus()
          : error instanceof Error &&
              "statusCode" in error &&
              typeof error.statusCode === "number"
            ? error.statusCode
            : 500;
      return reply.code(status).send({
        statusCode: status,
        message: errorMessages[status] ?? "Internal server error",
      });
    });
    scope.addContentTypeParser(
      uploadMime,
      { parseAs: "buffer" },
      (_request, body, done) => done(null, body),
    );
    scope.post(
      "/api/v1/admin/artwork/uploads",
      {
        bodyLimit: service.settings.uploadLimit,
        async onRequest(request) {
          await service.context.authorize(request, "catalog.write");
          if (request.headers["content-type"] !== uploadMime)
            throw new UnsupportedMediaTypeException();
          if (request.raw.destroyed || admitted)
            throw new ServiceUnavailableException();
          // Reserve the buffer before Fastify reads the authenticated upload.
          admitted = request;
        },
        onRequestAbort: async (request) => release(request),
        onTimeout: async (request) => release(request),
        onResponse: async (request) => release(request),
      },
      async (request, reply) => {
        const { x, y, w, h, ...subject } = parse(cropQuery, request.query);
        if (!Buffer.isBuffer(request.body))
          throw new UnsupportedMediaTypeException();
        const crop =
          x === undefined ||
          y === undefined ||
          w === undefined ||
          h === undefined
            ? undefined
            : { x, y, w, h };
        const asset = await service.upload(
          request,
          subject,
          request.body,
          crop,
        );
        return reply.code(201).send(asset);
      },
    );
  });
}
