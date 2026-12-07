import { randomUUID } from "node:crypto";
import {
  ConflictException,
  NotFoundException,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
  type OnApplicationShutdown,
} from "@nestjs/common";
import type { DatabaseClient, Prisma } from "@endercharts/database";
import type { FastifyRequest } from "fastify";
import {
  audit,
  found,
  mutate,
  requireRecent,
  type ApiContext,
  type ApiTransaction,
} from "../context.js";
import {
  optimizeArtwork,
  limitSharpResources,
  type ArtworkCrop,
} from "./image.js";
import {
  LocalArtworkStorage,
  artworkFormats,
  artworkSettings,
  artworkWidths,
  type ArtworkFormat,
  type ArtworkSettings,
  type ArtworkStorage,
  type ArtworkWidth,
} from "./storage.js";

export const ARTWORK_SERVICE = Symbol("Artwork service");

const day = 86_400_000;
const cleanupBatch = 20;
const readyAsset = {
  id: true,
  status: true,
  width: true,
  height: true,
  source: true,
  rightsRef: true,
  createdAt: true,
  approvedAt: true,
  retiredAt: true,
} as const;

const subjects = {
  artist: "artistId",
  track: "trackId",
  release: "releaseId",
  "release-family": "releaseFamilyId",
} as const;

export type ArtworkTarget = {
  kind: keyof typeof subjects;
  id: string;
  slot: "photo" | "banner" | "cover";
};

function forTarget(target: ArtworkTarget) {
  return { [subjects[target.kind]]: target.id, slot: target.slot };
}

function targetOf(row: {
  artistId: string | null;
  trackId: string | null;
  releaseId: string | null;
  releaseFamilyId: string | null;
  slot: string;
}): ArtworkTarget {
  const slot = row.slot as ArtworkTarget["slot"];
  if (row.artistId) return { kind: "artist", id: row.artistId, slot };
  if (row.trackId) return { kind: "track", id: row.trackId, slot };
  if (row.releaseId) return { kind: "release", id: row.releaseId, slot };
  return { kind: "release-family", id: found(row.releaseFamilyId), slot };
}

async function requireTarget(
  tx: DatabaseClient | ApiTransaction,
  target: ArtworkTarget,
) {
  const filter = {
    where: { id: target.id, archivedAt: null },
    select: { id: true },
  };
  switch (target.kind) {
    case "artist":
      return found(await tx.artist.findFirst(filter));
    case "track":
      return found(await tx.track.findFirst(filter));
    case "release":
      return found(await tx.release.findFirst(filter));
    case "release-family":
      return found(await tx.releaseFamily.findFirst(filter));
  }
}

export class ArtworkService implements OnApplicationShutdown {
  private uploadRunning = false;
  private cleanupPending:
    | Promise<{
        expired: number;
        removed: number;
        orphans: number;
      }>
    | undefined;
  private cleanupTimer?: ReturnType<typeof setTimeout>;
  private stopped = false;

  constructor(
    readonly context: ApiContext,
    readonly settings: ArtworkSettings = artworkSettings(),
    private readonly storage: ArtworkStorage = new LocalArtworkStorage(
      settings.root,
    ),
  ) {
    limitSharpResources();
  }

  onApplicationBootstrap() {
    if (this.settings.autoCleanup) this.scheduleCleanup(2 * 60_000);
  }

  private scheduleCleanup(ms: number) {
    this.cleanupTimer = setTimeout(() => {
      void this.clean()
        .catch(() => undefined)
        .finally(() => {
          if (!this.stopped) this.scheduleCleanup(day);
        });
    }, ms);
    this.cleanupTimer.unref();
  }

  async onApplicationShutdown() {
    this.stopped = true;
    clearTimeout(this.cleanupTimer);
    await this.cleanupPending?.catch(() => undefined);
    await this.storage.close();
  }

  async list(request: FastifyRequest, target: ArtworkTarget) {
    await this.context.authorize(request, "catalog.read");
    const db = this.context.database;
    await requireTarget(db, target);
    const [items, references] = await Promise.all([
      db.artworkAsset.findMany({
        where: forTarget(target),
        orderBy: [{ createdAt: "desc" }, { id: "asc" }],
        take: 50,
        select: readyAsset,
      }),
      db.artworkReference.findMany({
        where: forTarget(target),
        orderBy: [{ discoveredAt: "desc" }, { id: "asc" }],
        take: 20,
        select: { id: true, platform: true, url: true, discoveredAt: true },
      }),
    ]);
    return { items, references, maxUploadBytes: this.settings.uploadLimit };
  }

  async upload(
    request: FastifyRequest,
    target: ArtworkTarget,
    bytes: Buffer,
    crop?: ArtworkCrop,
  ) {
    if (bytes.length === 0) throw new UnprocessableEntityException();
    if (bytes.length > this.settings.uploadLimit)
      throw new PayloadTooLargeException();
    await this.context.authorize(request, "catalog.write");
    if (this.uploadRunning || this.stopped)
      throw new ServiceUnavailableException();
    this.uploadRunning = true;
    const id = randomUUID();
    let writingVariants = false;
    try {
      await requireTarget(this.context.database, target);
      await this.storage.quarantine(id, bytes);
      const output = await optimizeArtwork(
        bytes,
        this.settings.pixelLimit,
        crop,
      );
      await this.storage.remove(id, "quarantine");
      const size = BigInt(
        output.variants.reduce((sum, variant) => sum + variant.bytes.length, 0),
      );
      return await mutate(
        this.context,
        request,
        "catalog.write",
        async (tx, actor) => {
          await requireTarget(tx, target);
          const [_total, pending] = await Promise.all([
            tx.artworkAsset.aggregate({ _sum: { bytes: true } }),
            tx.artworkAsset.count({
              where: { ...forTarget(target), status: "staged" },
            }),
          ]);
          if (
            (_total._sum.bytes ?? 0n) + size >
            BigInt(this.settings.storageLimit)
          )
            throw new ConflictException("Artwork storage is full");
          if (pending >= 8)
            throw new ConflictException("Review the outstanding uploads first");
          writingVariants = true;
          await this.storage.write(id, output.variants);
          const asset = await tx.artworkAsset.create({
            data: {
              id,
              [subjects[target.kind]]: target.id,
              slot: target.slot,
              source: "upload",
              width: output.width,
              height: output.height,
              bytes: size,
            } as Prisma.ArtworkAssetUncheckedCreateInput,
            select: readyAsset,
          });
          await audit(tx, actor.id, "artwork.stage", "artwork_asset", id, {
            targetId: target.id,
            slot: target.slot,
          });
          return asset;
        },
      );
    } catch (error) {
      if (writingVariants) {
        // A disconnected response can hide a committed row. Leave its variants
        // intact unless a separate read confirms no registered asset exists.
        const exists = await this.context.database.artworkAsset
          .findUnique({
            where: { id },
            select: { id: true },
          })
          .catch(() => undefined);
        if (exists === null)
          await this.storage.remove(id, "variants").catch(() => undefined);
      }
      throw error;
    } finally {
      await this.storage.remove(id, "quarantine").catch(() => undefined);
      this.uploadRunning = false;
    }
  }

  approve(request: FastifyRequest, id: string, rightsRef: string) {
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      requireRecent(actor);
      const row = found(await tx.artworkAsset.findUnique({ where: { id } }));
      if (row.status !== "staged") throw new ConflictException();
      const target = targetOf(row);
      await requireTarget(tx, target);
      for (const width of artworkWidths) {
        for (const format of artworkFormats) {
          await this.storage.read(id, width, format).catch(() => {
            throw new ConflictException("Artwork files are unavailable");
          });
        }
      }
      const previous = await tx.artworkAsset.findFirst({
        where: { ...forTarget(target), status: "active" },
        select: { id: true },
      });
      const now = new Date();
      if (previous) {
        await tx.artworkAsset.update({
          where: { id: previous.id },
          data: { status: "retired", retiredAt: now },
          select: { id: true },
        });
        await audit(
          tx,
          actor.id,
          "artwork.replace",
          "artwork_asset",
          previous.id,
          { replacementId: id },
        );
      }
      const approved = await tx.artworkAsset.update({
        where: { id },
        data: { status: "active", rightsRef, approvedAt: now },
        select: readyAsset,
      });
      await audit(tx, actor.id, "artwork.approve", "artwork_asset", id, {
        targetId: target.id,
        slot: target.slot,
      });
      return approved;
    });
  }

  remove(request: FastifyRequest, id: string) {
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      requireRecent(actor);
      const row = found(
        await tx.artworkAsset.findUnique({
          where: { id },
          select: { status: true },
        }),
      );
      if (row.status === "retired") return;
      await tx.artworkAsset.update({
        where: { id },
        data: { status: "retired", retiredAt: new Date() },
        select: { id: true },
      });
      await audit(tx, actor.id, "artwork.remove", "artwork_asset", id);
    });
  }

  async preview(
    request: FastifyRequest,
    id: string,
    width: ArtworkWidth,
    format: ArtworkFormat,
  ) {
    await this.context.authorize(request, "catalog.read");
    found(
      await this.context.database.artworkAsset.findUnique({
        where: { id, status: { in: ["staged", "active"] } },
        select: { id: true },
      }),
    );
    return this.read(id, width, format);
  }

  async publicVariant(id: string, width: ArtworkWidth, format: ArtworkFormat) {
    const visible = { publishedAt: { lte: new Date() }, archivedAt: null };
    found(
      await this.context.database.artworkAsset.findUnique({
        where: {
          id,
          status: "active",
          rightsRef: { not: null },
          approvedAt: { not: null },
          OR: [
            { artist: visible },
            { track: visible },
            { release: { ...visible, family: visible } },
            { releaseFamily: visible },
          ],
        },
        select: { id: true },
      }),
    );
    return this.read(id, width, format);
  }

  private async read(id: string, width: ArtworkWidth, format: ArtworkFormat) {
    try {
      return await this.storage.read(id, width, format);
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === "ENOENT")
        throw new NotFoundException();
      throw new ServiceUnavailableException();
    }
  }

  async requestCleanup(request: FastifyRequest) {
    await mutate(this.context, request, "catalog.write", async (tx, actor) => {
      requireRecent(actor);
      await audit(
        tx,
        actor.id,
        "artwork.cleanup.request",
        "artwork_asset",
        null,
      );
    });
    return this.clean();
  }

  clean(now = new Date()) {
    this.cleanupPending ??= this.sweep(now).finally(() => {
      this.cleanupPending = undefined;
    });
    return this.cleanupPending;
  }

  private async sweep(now: Date) {
    const d = this.context.database;
    const stale = new Date(now.valueOf() - 7 * day);
    const old = new Date(now.valueOf() - day);
    const stages = await d.artworkAsset.findMany({
      where: { status: "staged", createdAt: { lt: stale } },
      take: cleanupBatch,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    const expired = stages.length
      ? (
          await d.artworkAsset.updateMany({
            where: {
              id: { in: stages.map(({ id }) => id) },
              status: "staged",
              createdAt: { lt: stale },
            },
            data: { status: "retired", retiredAt: now },
          })
        ).count
      : 0;
    const retired = await d.artworkAsset.findMany({
      where: { status: "retired", retiredAt: { lt: old } },
      take: cleanupBatch,
      orderBy: [{ retiredAt: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    let removed = 0;
    for (const { id } of retired) {
      await this.storage.remove(id, "variants");
      removed += (
        await d.artworkAsset.deleteMany({
          where: { id, status: "retired", retiredAt: { lt: old } },
        })
      ).count;
    }
    const quarantine = await this.storage.candidates(
      "quarantine",
      old,
      cleanupBatch,
    );
    for (const id of quarantine) await this.storage.remove(id, "quarantine");
    const variants = await this.storage.candidates(
      "variants",
      old,
      cleanupBatch,
    );
    const known = new Set(
      variants.length
        ? (
            await d.artworkAsset.findMany({
              where: { id: { in: variants } },
              select: { id: true },
            })
          ).map(({ id }) => id)
        : [],
    );
    const orphans = variants.filter((id) => !known.has(id));
    for (const id of orphans) await this.storage.remove(id, "variants");
    return { expired, removed, orphans: orphans.length + quarantine.length };
  }
}
