import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { ApiCookieAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import {
  API_CONTEXT,
  type ApiContext,
  type ApiTransaction,
  audit,
  date,
  found,
  id,
  mutate,
  name,
  page,
  pageQuery,
  parse,
  slug,
} from "./context.js";
import { ApiJsonBody, ApiOffsetPage, ApiPublicResponse } from "./openapi.js";
import {
  artistProfiles,
  artworkRef,
  normalizeProfiles,
  normalizeReleaseLinks,
  preserveReleaseAttributions,
  publicTrackLink,
  releaseMetadata,
  requireUniqueArtistName,
  requireUniqueTrackIdentity,
  trackMetadata,
} from "./admin/catalog-metadata.js";
import {
  artistCard,
  artistDetail,
  catalogSearch,
  creditSearch,
  familyCard,
  familyDetail,
  listArtists,
  listFamilies,
  listReleases,
  listTracks,
  releaseCard,
  releaseDetail,
  releaseView,
  trackCard,
  trackDetail,
} from "./admin/catalog-queries.js";

import {
  artworkCover,
  artistArtwork,
  releaseArtwork,
  trackArtwork,
  withArtistArtwork,
  withFamilyArtwork,
  withReleaseArtwork,
  withTrackArtwork,
} from "./catalog-artwork.js";

const visible = {
  get publishedAt() {
    return { lte: new Date() };
  },
  archivedAt: null,
} as const;
const bio = z.string().trim().max(2_000).nullable();
const isrc = z
  .string()
  .regex(/^[A-Z]{2}[A-Z0-9]{3}[0-9]{7}$/)
  .nullable();
const ids = z
  .array(id)
  .max(32)
  .refine((value) => new Set(value).size === value.length);
const listings = z
  .array(
    z.strictObject({
      trackId: id,
      disc: z.number().int().min(1).max(20),
      position: z.number().int().min(1).max(300),
    }),
  )
  .max(100)
  .refine(
    (value) =>
      new Set(value.map((item) => `${item.disc}:${item.position}`)).size ===
      value.length,
  );

const artistNew = z.strictObject({
  slug,
  displayName: name,
  biography: bio.optional(),
  profiles: artistProfiles.optional(),
  artworkRef: artworkRef.optional(),
  confirmDistinctName: z.boolean().optional(),
  publish: z.boolean().optional(),
});
const artistChanges = z.strictObject({
  displayName: name.optional(),
  biography: bio.optional(),
  profiles: artistProfiles.optional(),
  artworkRef: artworkRef.optional(),
  confirmDistinctName: z.boolean().optional(),
  publish: z.literal(true).optional(),
  archive: z.literal(true).optional(),
});
const ownedArtist = z.strictObject({
  displayName: name.optional(),
  biography: bio.optional(),
});
const trackNew = z.strictObject({
  slug,
  title: name,
  isrc: isrc.optional(),
  ...trackMetadata,
  confirmDistinctTrack: z.boolean().optional(),
  artistIds: ids.optional(),
  publish: z.boolean().optional(),
});
const trackChanges = z.strictObject({
  title: name.optional(),
  isrc: isrc.optional(),
  ...trackMetadata,
  confirmDistinctTrack: z.boolean().optional(),
  artistIds: ids.optional(),
  publish: z.literal(true).optional(),
  archive: z.literal(true).optional(),
});
const familyNew = z.strictObject({
  slug,
  title: name,
  publish: z.boolean().optional(),
});
const familyChanges = z.strictObject({
  title: name.optional(),
  publish: z.literal(true).optional(),
  archive: z.literal(true).optional(),
});
const releaseNew = z.strictObject({
  slug,
  title: name,
  familyId: id,
  kind: z.enum(["ALBUM", "EP", "SINGLE"]),
  edition: z.enum(["STANDARD", "DELUXE", "REISSUE", "OTHER"]).optional(),
  releaseDate: date.nullable().optional(),
  ...releaseMetadata,
  artistIds: ids.optional(),
  tracks: listings.optional(),
  publish: z.boolean().optional(),
});
const releaseChanges = z.strictObject({
  title: name.optional(),
  releaseDate: date.nullable().optional(),
  ...releaseMetadata,
  artistIds: ids.optional(),
  tracks: listings.optional(),
  publish: z.literal(true).optional(),
  archive: z.literal(true).optional(),
});
const releaseTrackPlacement = {
  disc: z.number().int().min(1).max(20),
  position: z.number().int().min(1).max(300),
  primaryAttribution: z.boolean().optional(),
};
const registerRelease = releaseNew
  .omit({ familyId: true, tracks: true })
  .extend({
    familyId: id.optional(),
    newFamily: familyNew.optional(),
    effectiveFrom: date.optional(),
    tracks: z
      .array(
        z.union([
          z.strictObject({ ...releaseTrackPlacement, trackId: id }),
          z.strictObject({ ...releaseTrackPlacement, newTrack: trackNew }),
        ]),
      )
      .min(1)
      .max(100)
      .refine(
        (items) =>
          new Set(items.map(({ disc, position }) => `${disc}:${position}`))
            .size === items.length,
      ),
  })
  .refine(({ familyId, newFamily }) => Boolean(familyId) !== Boolean(newFamily))
  .refine(
    ({ effectiveFrom, kind, releaseDate, tracks }) =>
      !tracks.some(({ primaryAttribution }) => primaryAttribution) ||
      Boolean(
        effectiveFrom &&
        releaseDate &&
        effectiveFrom >= releaseDate &&
        kind !== "SINGLE",
      ),
  );
const platformAssociation = z.strictObject({
  trackId: id,
  platform: z.enum(["SPOTIFY", "SOUNDCLOUD"]),
  externalId: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[A-Za-z0-9:._-]+$/),
  url: z.url().max(350).optional(),
  effectiveFrom: date,
  effectiveUntil: date.optional(),
  primary: z.boolean().default(true),
});
const releaseAttribution = z.strictObject({
  trackId: id,
  familyId: id,
  effectiveFrom: date,
  effectiveUntil: date.optional(),
});
const closeMapping = z.strictObject({ effectiveUntil: date });
const searchQuery = pageQuery.extend({
  q: z
    .string()
    .trim()
    .min(2)
    .max(100)
    .regex(/^[^%_\\]+$/u),
});

function defined<T extends Record<string, unknown>>(fields: T) {
  return Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as {
    [Key in keyof T]: Exclude<T[Key], undefined>;
  };
}

function temporal(publish?: boolean, archive?: boolean) {
  return {
    ...(publish ? { publishedAt: new Date() } : {}),
    ...(archive ? { archivedAt: new Date() } : {}),
  };
}
function credits(artistIds: string[]) {
  return artistIds.map((artistId, index) => ({
    artistId,
    position: index + 1,
    role: index === 0 ? "primary" : "featured",
  }));
}
function trackListing(items: z.output<typeof listings>) {
  return items.map(({ trackId, disc, position }) => ({
    trackId,
    discNumber: disc,
    trackNumber: position,
  }));
}
function releaseDate(value: string | null | undefined) {
  return value ? new Date(`${value}T00:00:00.000Z`) : null;
}

async function registerTrack(
  tx: ApiTransaction,
  input: z.output<typeof trackNew>,
) {
  const {
    artistIds = [],
    confirmDistinctTrack,
    publish,
    releaseDate: released,
    ...fields
  } = input;
  await requireUniqueTrackIdentity(tx, {
    isrc: fields.isrc,
    title: fields.title,
    primaryArtist: artistIds[0],
    confirmDistinct: confirmDistinctTrack,
  });
  return tx.track.create({
    data: {
      ...defined(fields),
      ...temporal(publish),
      releaseDate: releaseDate(released),
      artistCredits: { create: credits(artistIds) },
    },
    select: trackCard,
  });
}

type ReleaseInput = z.output<typeof releaseNew>;

async function registerReleaseRecord(tx: ApiTransaction, input: ReleaseInput) {
  const {
    publish,
    artistIds = [],
    tracks = [],
    releaseDate: released,
    familyId,
    spotifyUrl,
    soundcloudUrl,
    ...fields
  } = input;
  return tx.release.create({
    data: {
      ...defined(fields),
      ...normalizeReleaseLinks(spotifyUrl, soundcloudUrl),
      ...temporal(publish),
      family: { connect: { id: familyId } },
      releaseDate: releaseDate(released),
      artistCredits: { create: credits(artistIds) },
      trackListing: { create: trackListing(tracks) },
    },
    select: releaseCard,
  });
}

const publicArtworkRef = z.union([id, z.literal("fictional-placeholder")]);
const artistProjection = z.object({
  id,
  slug: z.string(),
  displayName: z.string(),
  artworkRef: publicArtworkRef.optional(),
  artworkWidth: z.number().int().positive().optional(),
});
const trackProjection = z.object({
  id,
  slug: z.string(),
  title: z.string(),
  artworkRef: publicArtworkRef.optional(),
  artworkWidth: z.number().int().positive().optional(),
});
const releaseProjection = trackProjection.extend({
  familyId: id,
  kind: z.enum(["ALBUM", "EP", "SINGLE"]),
  edition: z.enum(["STANDARD", "DELUXE", "REISSUE", "OTHER"]),
  releaseDate: date.nullable(),
});
const platformProjection = z.object({ platform: z.string(), url: z.url() });
const offsetProjection = (item: z.ZodType) =>
  z.object({ items: z.array(item), nextOffset: z.number().int().nullable() });

function publicArtistProfiles(
  profiles: { platform: string; url: string | null }[],
) {
  return profiles.flatMap(({ platform, url }) => {
    const parsed = artistProfiles.safeParse([{ platform, url }]);
    if (!parsed.success) return [];
    try {
      return normalizeProfiles(parsed.data).map((value) => ({
        platform: value.platform,
        url: value.url,
      }));
    } catch {
      return [];
    }
  });
}

function publicReleaseLinks(
  spotifyUrl: string | null,
  soundcloudUrl: string | null,
) {
  return (["SPOTIFY", "SOUNDCLOUD"] as const).flatMap((platform) => {
    try {
      const url =
        platform === "SPOTIFY"
          ? normalizeReleaseLinks(spotifyUrl, undefined).spotifyUrl
          : normalizeReleaseLinks(undefined, soundcloudUrl).soundcloudUrl;
      return url ? [{ platform, url }] : [];
    } catch {
      return [];
    }
  });
}

@ApiTags("Public catalog")
@Controller("api/v1")
export class CatalogPublicController {
  constructor(@Inject(API_CONTEXT) private readonly context: ApiContext) {}

  @Get("artists/:id")
  @ApiPublicResponse(
    artistProjection.extend({
      biography: z.string().nullable(),
      artworkRef: publicArtworkRef.nullable(),
      artworkBannerRef: id.optional(),
      artworkBannerWidth: z.number().int().positive().optional(),
      profiles: z.array(platformProjection),
    }),
  )
  async artist(@Param("id") raw: string) {
    const { socialProfiles, ...artist } = found(
      await this.context.database.artist.findFirst({
        where: { id: parse(id, raw), ...visible },
        select: {
          ...artistArtwork,
          biography: true,
          artworkRef: true,
          socialProfiles: {
            orderBy: [{ platform: "asc" }, { id: "asc" }],
            select: { platform: true, url: true },
            take: 8,
          },
        },
      }),
    );
    return {
      ...withArtistArtwork(artist),
      profiles: publicArtistProfiles(socialProfiles),
    };
  }

  @Get("artists/:id/tracks")
  @ApiOffsetPage()
  @ApiPublicResponse(offsetProjection(trackProjection))
  async artistTracks(@Param("id") raw: string, @Query() query: unknown) {
    const artistId = parse(id, raw);
    const { limit = 20, offset = 0 } = parse(pageQuery, query);
    return this.context.database.$transaction(
      async (tx) => {
        found(
          await tx.artist.findFirst({
            where: { id: artistId, ...visible },
            select: { id: true },
          }),
        );
        const tracks = await tx.track.findMany({
          where: { ...visible, artistCredits: { some: { artistId } } },
          select: trackArtwork(),
          orderBy: [{ title: "asc" }, { id: "asc" }],
          skip: offset,
          take: limit + 1,
        });
        return page(tracks.map(withTrackArtwork), limit, offset);
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  @Get("artists/:id/discography")
  @ApiOffsetPage()
  async discography(@Param("id") raw: string, @Query() query: unknown) {
    const artistId = parse(id, raw);
    const { limit = 20, offset = 0 } = parse(pageQuery, query);
    await this.artist(artistId);
    const rows = await this.context.database.release.findMany({
      where: {
        ...visible,
        family: visible,
        artistCredits: { some: { artistId } },
      },
      orderBy: [{ releaseDate: "desc" }, { id: "asc" }],
      skip: offset,
      take: limit + 1,
      select: releaseArtwork,
    });
    return page(rows.map(withReleaseArtwork).map(releaseView), limit, offset);
  }

  @Get("tracks/:id")
  @ApiPublicResponse(
    trackProjection.extend({
      artists: z.array(artistProjection),
      artworkRef: publicArtworkRef.nullable(),
      releaseDate: date.nullable(),
      platformLinks: z.array(platformProjection),
    }),
  )
  async track(@Param("id") raw: string) {
    const today = new Date(new Date().toISOString().slice(0, 10));
    const track = found(
      await this.context.database.track.findFirst({
        where: { id: parse(id, raw), ...visible },
        select: {
          ...trackArtwork(today),
          releaseDate: true,
          artworkRef: true,
          artistCredits: {
            where: { artist: visible },
            orderBy: { position: "asc" },
            take: 32,
            select: { artist: { select: artistCard } },
          },
          recordingAssignments: {
            where: {
              isPrimary: true,
              effectiveFrom: { lte: today },
              OR: [{ effectiveUntil: null }, { effectiveUntil: { gt: today } }],
              recording: { archivedAt: null, url: { not: null } },
            },
            orderBy: { effectiveFrom: "desc" },
            take: 2,
            select: { recording: { select: { platform: true, url: true } } },
          },
        },
      }),
    );
    const image = withTrackArtwork(track);
    return {
      id: track.id,
      slug: track.slug,
      title: track.title,
      artworkRef: image.artworkRef ?? null,
      ...(image.artworkWidth ? { artworkWidth: image.artworkWidth } : {}),
      releaseDate: track.releaseDate?.toISOString().slice(0, 10) ?? null,
      artists: track.artistCredits.map((item) => item.artist),
      platformLinks: track.recordingAssignments.flatMap(({ recording }) => {
        const url = publicTrackLink(recording.platform, recording.url);
        return url ? [{ platform: recording.platform, url }] : [];
      }),
    };
  }

  @Get("tracks/:id/releases")
  @ApiOffsetPage()
  @ApiPublicResponse(offsetProjection(releaseProjection))
  async trackReleases(@Param("id") raw: string, @Query() query: unknown) {
    const trackId = parse(id, raw);
    const { limit = 20, offset = 0 } = parse(pageQuery, query);
    return this.context.database.$transaction(
      async (tx) => {
        found(
          await tx.track.findFirst({
            where: { id: trackId, ...visible },
            select: { id: true },
          }),
        );
        const releases = await tx.release.findMany({
          where: {
            ...visible,
            family: visible,
            trackListing: { some: { trackId } },
          },
          select: releaseArtwork,
          orderBy: [{ releaseDate: "desc" }, { id: "asc" }],
          skip: offset,
          take: limit + 1,
        });
        return page(
          releases.map(withReleaseArtwork).map(releaseView),
          limit,
          offset,
        );
      },
      { isolationLevel: "RepeatableRead" },
    );
  }

  @Get("releases/:id")
  @ApiPublicResponse(
    releaseProjection.extend({
      artists: z.array(artistProjection),
      tracks: z.array(
        z.object({
          discNumber: z.number().int(),
          trackNumber: z.number().int(),
          track: trackProjection,
        }),
      ),
      artworkRef: publicArtworkRef.nullable(),
      platformLinks: z.array(platformProjection),
    }),
  )
  async release(@Param("id") raw: string) {
    const release = found(
      await this.context.database.release.findFirst({
        where: { id: parse(id, raw), ...visible, family: visible },
        select: {
          ...releaseArtwork,
          artworkRef: true,
          spotifyUrl: true,
          soundcloudUrl: true,
          artistCredits: {
            where: { artist: visible },
            orderBy: { position: "asc" },
            take: 32,
            select: { artist: { select: artistCard } },
          },
          trackListing: {
            where: { track: visible },
            orderBy: [{ discNumber: "asc" }, { trackNumber: "asc" }],
            take: 100,
            select: {
              discNumber: true,
              trackNumber: true,
              track: { select: trackArtwork() },
            },
          },
        },
      }),
    );
    const {
      artistCredits,
      trackListing,
      spotifyUrl,
      soundcloudUrl,
      ...identity
    } = release;
    return {
      ...releaseView(withReleaseArtwork(identity)),
      artists: artistCredits.map((item) => item.artist),
      tracks: trackListing.map(({ track, ...position }) => ({
        ...position,
        track: withTrackArtwork(track),
      })),
      platformLinks: publicReleaseLinks(spotifyUrl, soundcloudUrl),
    };
  }

  @Get("release-families/:id")
  @ApiOffsetPage()
  async family(@Param("id") raw: string, @Query() query: unknown) {
    const { limit = 20, offset = 0 } = parse(pageQuery, query);
    const row = found(
      await this.context.database.releaseFamily.findFirst({
        where: { id: parse(id, raw), ...visible },
        select: {
          ...familyCard,
          artworkAssets: artworkCover,
          releases: {
            where: visible,
            select: releaseArtwork,
            orderBy: [{ releaseDate: "desc" }, { id: "asc" }],
            skip: offset,
            take: limit + 1,
          },
        },
      }),
    );
    const { releases, ...family } = row;
    return {
      ...withFamilyArtwork(family),
      releases: page(
        releases.map(withReleaseArtwork).map(releaseView),
        limit,
        offset,
      ),
    };
  }

  @Get("search")
  @ApiOffsetPage()
  @ApiQuery({
    name: "q",
    schema: { type: "string", minLength: 2, maxLength: 100 },
  })
  async search(@Query() query: unknown) {
    const { q, limit = 20, offset = 0 } = parse(searchQuery, query);
    const match = { contains: q, mode: "insensitive" as const };
    const scope = {
      orderBy: { id: "asc" as const },
      skip: offset,
      take: limit + 1,
    };
    const db = this.context.database;
    const [artists, tracks, releases] = await Promise.all([
      db.artist.findMany({
        ...scope,
        where: { ...visible, displayName: match },
        select: artistArtwork,
      }),
      db.track.findMany({
        ...scope,
        where: { ...visible, title: match },
        select: trackArtwork(),
      }),
      db.release.findMany({
        ...scope,
        where: { ...visible, family: visible, title: match },
        select: releaseArtwork,
      }),
    ]);
    return {
      artists: page(artists.map(withArtistArtwork), limit, offset),
      tracks: page(tracks.map(withTrackArtwork), limit, offset),
      releases: page(
        releases.map(withReleaseArtwork).map(releaseView),
        limit,
        offset,
      ),
    };
  }
}

@ApiTags("Catalog administration")
@ApiCookieAuth()
@Controller("api/v1/admin/catalog")
export class CatalogAdminController {
  constructor(@Inject(API_CONTEXT) private readonly context: ApiContext) {}

  @Get()
  @ApiOffsetPage()
  async list(@Req() request: FastifyRequest, @Query() query: unknown) {
    await this.context.authorize(request, "catalog.read");
    const { limit = 20, offset = 0 } = parse(pageQuery, query);
    const window = {
      orderBy: { id: "asc" as const },
      skip: offset,
      take: limit + 1,
    };
    const db = this.context.database;
    const state = { publishedAt: true, archivedAt: true } as const;
    const [artists, tracks, families, releases] = await Promise.all([
      db.artist.findMany({ ...window, select: { ...artistCard, ...state } }),
      db.track.findMany({ ...window, select: { ...trackCard, ...state } }),
      db.releaseFamily.findMany({
        ...window,
        select: { ...familyCard, ...state },
      }),
      db.release.findMany({ ...window, select: { ...releaseCard, ...state } }),
    ]);
    return {
      artists: page(artists, limit, offset),
      tracks: page(tracks, limit, offset),
      families: page(families, limit, offset),
      releases: page(releases.map(releaseView), limit, offset),
    };
  }

  @Get("artists")
  @ApiOffsetPage()
  @ApiQuery({ name: "q", required: false })
  @ApiQuery({
    name: "sort",
    required: false,
    enum: ["name", "name-desc", "recent"],
  })
  async artists(@Req() req: FastifyRequest, @Query() query: unknown) {
    await this.context.authorize(req, "catalog.read");
    return listArtists(this.context.database, parse(catalogSearch, query));
  }

  @Get("artists/:id")
  async artist(@Req() req: FastifyRequest, @Param("id") key: string) {
    await this.context.authorize(req, "catalog.read");
    return artistDetail(this.context.database, parse(id, key));
  }

  @Get("tracks")
  @ApiOffsetPage()
  @ApiQuery({ name: "q", required: false })
  @ApiQuery({
    name: "sort",
    required: false,
    enum: ["name", "name-desc", "recent"],
  })
  @ApiQuery({ name: "artistId", required: false })
  async tracks(@Req() req: FastifyRequest, @Query() query: unknown) {
    await this.context.authorize(req, "catalog.read");
    return listTracks(this.context.database, parse(creditSearch, query));
  }

  @Get("tracks/:id")
  async track(@Req() req: FastifyRequest, @Param("id") key: string) {
    await this.context.authorize(req, "catalog.read");
    return trackDetail(this.context.database, parse(id, key));
  }

  @Get("release-families")
  @ApiOffsetPage()
  @ApiQuery({ name: "q", required: false })
  @ApiQuery({
    name: "sort",
    required: false,
    enum: ["name", "name-desc", "recent"],
  })
  async families(@Req() req: FastifyRequest, @Query() query: unknown) {
    await this.context.authorize(req, "catalog.read");
    return listFamilies(this.context.database, parse(catalogSearch, query));
  }

  @Get("release-families/:id")
  async family(@Req() req: FastifyRequest, @Param("id") key: string) {
    await this.context.authorize(req, "catalog.read");
    return familyDetail(this.context.database, parse(id, key));
  }

  @Get("releases")
  @ApiOffsetPage()
  @ApiQuery({ name: "q", required: false })
  @ApiQuery({
    name: "sort",
    required: false,
    enum: ["name", "name-desc", "recent"],
  })
  @ApiQuery({ name: "artistId", required: false })
  async releases(@Req() req: FastifyRequest, @Query() query: unknown) {
    await this.context.authorize(req, "catalog.read");
    return listReleases(this.context.database, parse(creditSearch, query));
  }

  @Get("releases/:id")
  async release(@Req() req: FastifyRequest, @Param("id") key: string) {
    await this.context.authorize(req, "catalog.read");
    return releaseDetail(this.context.database, parse(id, key));
  }

  @Post("artists")
  @ApiJsonBody(artistNew)
  createArtist(@Req() request: FastifyRequest, @Body() body: unknown) {
    const {
      publish,
      profiles = [],
      confirmDistinctName,
      ...data
    } = parse(artistNew, body);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      await requireUniqueArtistName(tx, data.displayName, confirmDistinctName);
      const result = await tx.artist.create({
        data: {
          ...defined(data),
          ...temporal(publish),
          socialProfiles: { create: normalizeProfiles(profiles) },
        },
        select: artistCard,
      });
      await audit(tx, actor.id, "catalog.artist.create", "artist", result.id);
      return result;
    });
  }

  @Patch("artists/:id")
  @ApiJsonBody(artistChanges)
  updateArtist(
    @Req() request: FastifyRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const { publish, archive, profiles, confirmDistinctName, ...data } = parse(
      artistChanges,
      body,
    );
    const key = parse(id, raw);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      if (data.displayName)
        await requireUniqueArtistName(
          tx,
          data.displayName,
          confirmDistinctName,
          key,
        );
      const result = await tx.artist.update({
        where: { id: key },
        data: {
          ...defined(data),
          ...temporal(publish, archive),
          ...(profiles
            ? {
                socialProfiles: {
                  deleteMany: {},
                  create: normalizeProfiles(profiles),
                },
              }
            : {}),
        },
        select: artistCard,
      });
      await audit(tx, actor.id, "catalog.artist.update", "artist", result.id);
      return result;
    });
  }

  @Post("tracks")
  @ApiJsonBody(trackNew)
  createTrack(@Req() request: FastifyRequest, @Body() body: unknown) {
    const data = parse(trackNew, body);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      const result = await registerTrack(tx, data);
      await audit(tx, actor.id, "catalog.track.create", "track", result.id);
      return result;
    });
  }

  @Patch("tracks/:id")
  @ApiJsonBody(trackChanges)
  updateTrack(
    @Req() request: FastifyRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const {
      publish,
      archive,
      artistIds,
      releaseDate: released,
      confirmDistinctTrack,
      ...data
    } = parse(trackChanges, body);
    const key = parse(id, raw);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      if (
        data.title !== undefined ||
        artistIds !== undefined ||
        data.isrc !== undefined
      ) {
        const current = found(
          await tx.track.findUnique({
            where: { id: key },
            select: {
              title: true,
              artistCredits: {
                where: { position: 1 },
                take: 1,
                select: { artistId: true },
              },
            },
          }),
        );
        await requireUniqueTrackIdentity(tx, {
          isrc: data.isrc,
          title: data.title ?? current.title,
          primaryArtist:
            artistIds === undefined
              ? current.artistCredits[0]?.artistId
              : artistIds[0],
          confirmDistinct:
            confirmDistinctTrack ??
            (data.title === undefined && artistIds === undefined),
          trackId: key,
        });
      }
      const result = await tx.track.update({
        where: { id: key },
        data: {
          ...defined(data),
          ...temporal(publish, archive),
          ...(released === undefined
            ? {}
            : { releaseDate: releaseDate(released) }),
          ...(artistIds
            ? { artistCredits: { deleteMany: {}, create: credits(artistIds) } }
            : {}),
        },
        select: trackCard,
      });
      await audit(tx, actor.id, "catalog.track.update", "track", result.id);
      return result;
    });
  }

  @Post("release-families")
  @ApiJsonBody(familyNew)
  createFamily(@Req() request: FastifyRequest, @Body() body: unknown) {
    const { publish, ...data } = parse(familyNew, body);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      const result = await tx.releaseFamily.create({
        data: { ...defined(data), ...temporal(publish) },
        select: familyCard,
      });
      await audit(
        tx,
        actor.id,
        "catalog.family.create",
        "release_family",
        result.id,
      );
      return result;
    });
  }

  @Patch("release-families/:id")
  @ApiJsonBody(familyChanges)
  updateFamily(
    @Req() request: FastifyRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const { publish, archive, ...data } = parse(familyChanges, body);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      const result = await tx.releaseFamily.update({
        where: { id: parse(id, raw) },
        data: { ...defined(data), ...temporal(publish, archive) },
        select: familyCard,
      });
      await audit(
        tx,
        actor.id,
        "catalog.family.update",
        "release_family",
        result.id,
      );
      return result;
    });
  }

  @Post("releases")
  @ApiJsonBody(releaseNew)
  createRelease(@Req() request: FastifyRequest, @Body() body: unknown) {
    const input = parse(releaseNew, body);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      const result = await registerReleaseRecord(tx, input);
      await audit(tx, actor.id, "catalog.release.create", "release", result.id);
      return releaseView(result);
    });
  }

  @Post("releases/register")
  @ApiJsonBody(registerRelease)
  createCompleteRelease(@Req() req: FastifyRequest, @Body() body: unknown) {
    const { familyId, newFamily, effectiveFrom, tracks, ...input } = parse(
      registerRelease,
      body,
    );
    return mutate(this.context, req, "catalog.write", async (tx, actor) => {
      const family = newFamily
        ? await tx.releaseFamily.create({
            data: {
              slug: newFamily.slug,
              title: newFamily.title,
              ...temporal(newFamily.publish),
            },
            select: { id: true },
          })
        : found(
            await tx.releaseFamily.findFirst({
              where: { id: familyId!, archivedAt: null },
              select: { id: true },
            }),
          );
      const placements = [];
      const primaryTracks = new Set<string>();
      for (const placement of tracks) {
        const track =
          "newTrack" in placement
            ? await registerTrack(tx, {
                ...placement.newTrack,
                ...(placement.newTrack.artistIds !== undefined ||
                input.artistIds === undefined
                  ? {}
                  : { artistIds: input.artistIds }),
              })
            : found(
                await tx.track.findFirst({
                  where: { id: placement.trackId, archivedAt: null },
                  select: { id: true },
                }),
              );
        placements.push({
          trackId: track.id,
          disc: placement.disc,
          position: placement.position,
        });
        if (placement.primaryAttribution) primaryTracks.add(track.id);
      }
      const result = await registerReleaseRecord(tx, {
        ...input,
        familyId: family.id,
        tracks: placements,
      });
      if (primaryTracks.size > 0) {
        const starts = releaseDate(effectiveFrom);
        if (!starts)
          throw new BadRequestException("An attribution start is required");
        await tx.releaseTrackAttribution.createMany({
          data: [...primaryTracks].map((trackId) => ({
            trackId,
            familyId: family.id,
            effectiveFrom: starts,
          })),
        });
      }
      await audit(
        tx,
        actor.id,
        "catalog.release.register",
        "release",
        result.id,
        {
          familyId: family.id,
          trackCount: String(placements.length),
        },
      );
      return { ...releaseView(result), tracks: placements };
    });
  }

  @Patch("releases/:id")
  @ApiJsonBody(releaseChanges)
  updateRelease(
    @Req() request: FastifyRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const {
      publish,
      archive,
      artistIds,
      tracks,
      releaseDate: released,
      spotifyUrl,
      soundcloudUrl,
      ...data
    } = parse(releaseChanges, body);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      const result = await tx.release.update({
        where: { id: parse(id, raw) },
        data: {
          ...defined(data),
          ...temporal(publish, archive),
          ...normalizeReleaseLinks(spotifyUrl, soundcloudUrl),
          ...(released === undefined
            ? {}
            : { releaseDate: releaseDate(released) }),
          ...(artistIds
            ? { artistCredits: { deleteMany: {}, create: credits(artistIds) } }
            : {}),
          ...(tracks
            ? { trackListing: { deleteMany: {}, create: trackListing(tracks) } }
            : {}),
        },
        select: releaseCard,
      });
      if (tracks !== undefined || released !== undefined)
        await preserveReleaseAttributions(tx, result.familyId);
      await audit(tx, actor.id, "catalog.release.update", "release", result.id);
      return releaseView(result);
    });
  }

  @Post("track-recordings")
  @ApiJsonBody(platformAssociation)
  createAssociation(@Req() request: FastifyRequest, @Body() body: unknown) {
    const value = parse(platformAssociation, body);
    const url = publicTrackLink(value.platform, value.url);
    if (value.url && !url)
      throw new ForbiddenException("Unsupported public provider link");
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      const recording = await tx.platformRecording.upsert({
        where: {
          platform_externalId: {
            platform: value.platform,
            externalId: value.externalId,
          },
        },
        create: {
          platform: value.platform,
          externalId: value.externalId,
          ...(url ? { url } : {}),
        },
        update: url ? { url } : {},
        select: { id: true },
      });
      const result = await tx.trackRecordingAssignment.create({
        data: {
          trackId: value.trackId,
          recordingId: recording.id,
          platform: value.platform,
          isPrimary: value.primary,
          effectiveFrom: new Date(value.effectiveFrom),
          effectiveUntil: releaseDate(value.effectiveUntil),
        },
        select: { id: true, trackId: true, recordingId: true, isPrimary: true },
      });
      await audit(
        tx,
        actor.id,
        "catalog.recording.associate",
        "track",
        result.trackId,
        { assignmentId: result.id },
      );
      return result;
    });
  }

  @Patch("track-recordings/:id")
  @ApiJsonBody(closeMapping)
  closeAssociation(
    @Req() request: FastifyRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const value = parse(closeMapping, body);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      const result = await tx.trackRecordingAssignment.update({
        where: { id: parse(id, raw) },
        data: { effectiveUntil: new Date(value.effectiveUntil) },
        select: { id: true, trackId: true },
      });
      await audit(
        tx,
        actor.id,
        "catalog.recording.close",
        "track",
        result.trackId,
        { assignmentId: result.id, effectiveUntil: value.effectiveUntil },
      );
      return result;
    });
  }

  @Post("release-attributions")
  @ApiJsonBody(releaseAttribution)
  createAttribution(@Req() request: FastifyRequest, @Body() body: unknown) {
    const value = parse(releaseAttribution, body);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      const result = await tx.releaseTrackAttribution.create({
        data: {
          trackId: value.trackId,
          familyId: value.familyId,
          effectiveFrom: new Date(value.effectiveFrom),
          effectiveUntil: releaseDate(value.effectiveUntil),
        },
        select: { id: true, trackId: true, familyId: true },
      });
      await audit(
        tx,
        actor.id,
        "catalog.attribution.add",
        "track",
        result.trackId,
        { attributionId: result.id },
      );
      return result;
    });
  }

  @Patch("release-attributions/:id")
  @ApiJsonBody(closeMapping)
  closeAttribution(
    @Req() request: FastifyRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const value = parse(closeMapping, body);
    return mutate(this.context, request, "catalog.write", async (tx, actor) => {
      const result = await tx.releaseTrackAttribution.update({
        where: { id: parse(id, raw) },
        data: { effectiveUntil: new Date(value.effectiveUntil) },
        select: { id: true, trackId: true },
      });
      await audit(
        tx,
        actor.id,
        "catalog.attribution.close",
        "track",
        result.trackId,
        { attributionId: result.id, effectiveUntil: value.effectiveUntil },
      );
      return result;
    });
  }
}

@ApiTags("Artist self-service")
@ApiCookieAuth()
@Controller("api/v1/artist/artists")
export class OwnedArtistController {
  constructor(@Inject(API_CONTEXT) private readonly context: ApiContext) {}

  @Patch(":id")
  @ApiJsonBody(ownedArtist)
  update(
    @Req() request: FastifyRequest,
    @Param("id") raw: string,
    @Body() body: unknown,
  ) {
    const artistId = parse(id, raw);
    const data = parse(ownedArtist, body);
    return mutate(
      this.context,
      request,
      "artists.edit.owned",
      async (tx, actor) => {
        const ownership = await tx.artistOwnership.findUnique({
          where: { artistId_userId: { artistId, userId: actor.id } },
          select: { artistId: true },
        });
        if (!ownership) throw new ForbiddenException();
        const result = await tx.artist.update({
          where: { id: artistId },
          data: defined(data),
          select: { ...artistCard, biography: true },
        });
        await audit(tx, actor.id, "artist.profile.update", "artist", artistId);
        return result;
      },
    );
  }
}
