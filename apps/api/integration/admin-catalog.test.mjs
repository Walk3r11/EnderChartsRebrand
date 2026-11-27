import assert from "node:assert/strict";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";

import { openApiFixture } from "./fixture.mjs";

let fixture;
let admin;
let moderator;
let ordinary;
const prefix = `catalog-${randomBytes(4).toString("hex")}`;
const catalog = "/api/v1/admin/catalog";

before(async () => {
  fixture = await openApiFixture("phase5-catalog");
  [admin, moderator, ordinary] = await Promise.all([
    fixture.provision({ role: "administrator" }),
    fixture.provision({ role: "moderator" }),
    fixture.provision(),
  ]);
});

after(async () => {
  await fixture?.close();
});

async function request(
  method,
  path,
  { role = "admin", body, status = 200 } = {},
) {
  const cookie = { admin, moderator, ordinary }[role]?.cookie;
  const result = await fixture.request(method, `${catalog}${path}`, {
    cookie,
    body,
  });
  assert.equal(result.statusCode, status, result.body);
  assert.match(result.headers["cache-control"] ?? "", /no-store/);
  return result.json();
}

test("catalogue lists require staff and moderators cannot write", async () => {
  await request("GET", "/artists", { role: "guest", status: 401 });
  await request("GET", "/artists", { role: "ordinary", status: 403 });
  await request("GET", "/artists", { role: "moderator" });
  await request("POST", "/artists", {
    role: "moderator",
    status: 403,
    body: { slug: prefix, displayName: prefix },
  });
});

test("artist profiles validate, duplicate names require review and search is paginated", async () => {
  const artist = {
    slug: `${prefix}-artist-primary`,
    displayName: `${prefix} Blue Artist`,
    biography: "Fictional collaborative musician.",
    artworkRef: "fictional-placeholder",
    profiles: [
      {
        platform: "spotify",
        url: "https://open.spotify.com/artist/fictional?si=fixture#info",
      },
      {
        platform: "soundcloud",
        url: "https://soundcloud.com/fictional-catalog-artist",
      },
      { platform: "x", url: `https://twitter.com/${prefix.slice(-8)}` },
      {
        platform: "tiktok",
        url: `https://www.tiktok.com/@fictional_${prefix.slice(-8)}`,
      },
    ],
  };
  const created = await request("POST", "/artists", {
    status: 201,
    body: artist,
  });
  let detail = await request("GET", `/artists/${created.id}`);
  assert.equal(detail.biography, artist.biography);
  assert.equal(detail.artworkRef, artist.artworkRef);
  assert.equal(
    detail.profiles.find(({ platform }) => platform === "spotify").url,
    "https://open.spotify.com/artist/fictional",
  );
  assert.equal(
    detail.profiles.find(({ platform }) => platform === "x").url,
    `https://x.com/${prefix.slice(-8)}`,
  );

  await request("POST", "/artists", {
    status: 409,
    body: {
      slug: `${prefix}-artist-alias`,
      displayName: artist.displayName.toUpperCase(),
    },
  });
  await request("POST", "/artists", {
    status: 409,
    body: {
      slug: `${prefix}-artist-duplicate`,
      displayName: `${prefix} Different Artist`,
      profiles: artist.profiles,
    },
  });
  await request("POST", "/artists", {
    status: 403,
    body: {
      slug: `${prefix}-invalid-artist`,
      displayName: `${prefix} Invalid Artist`,
      profiles: [
        { platform: "spotify", url: "https://example.test/artist/fictional" },
      ],
    },
  });
  await request("PATCH", `/artists/${created.id}`, {
    body: {
      profiles: [{ platform: "x", url: `https://x.com/${prefix.slice(-8)}` }],
    },
  });
  detail = await request("GET", `/artists/${created.id}`);
  assert.deepEqual(
    detail.profiles.map(({ platform }) => platform),
    ["x"],
  );

  const sameName = await request("POST", "/artists", {
    status: 201,
    body: {
      slug: `${prefix}-artist-same-name`,
      displayName: artist.displayName,
      confirmDistinctName: true,
    },
  });
  const first = await request("GET", `/artists?q=${prefix}&limit=1&sort=name`);
  const second = await request(
    "GET",
    `/artists?q=${prefix}&limit=1&sort=name&offset=${first.nextOffset}`,
  );
  assert.equal(first.items.length, 1);
  assert.equal(first.nextOffset, 1);
  assert.equal(second.nextOffset, null);
  assert.deepEqual(
    [first.items[0].id, second.items[0].id].sort(),
    [created.id, sameName.id].sort(),
  );
  await request("PATCH", `/artists/${created.id}`, { body: { archive: true } });
  assert.ok((await request("GET", `/artists/${created.id}`)).archivedAt);
});

test("atomic release registration preserves attribution and deduplicates platform identities", async () => {
  const artist = await request("POST", "/artists", {
    status: 201,
    body: {
      slug: `${prefix}-release-artist`,
      displayName: `${prefix} Release Artist`,
      publish: true,
    },
  });
  const isrc = `USZZZ26${String(randomInt(100000)).padStart(5, "0")}`;
  const existing = await request("POST", "/tracks", {
    status: 201,
    body: {
      slug: `${prefix}-existing-track`,
      title: `${prefix} Existing Track`,
      isrc,
      releaseDate: "2025-01-01",
      artistIds: [artist.id],
      publish: true,
      explicit: true,
    },
  });
  for (const duplicate of [
    { title: "Different title", isrc, confirmDistinctTrack: true },
    { title: existing.title, isrc: null },
  ]) {
    await request("POST", "/tracks", {
      status: 409,
      body: {
        ...duplicate,
        slug: `${prefix}-duplicate`,
        artistIds: [artist.id],
      },
    });
  }

  const released = await request("POST", "/releases/register", {
    status: 201,
    body: {
      slug: `${prefix}-album`,
      title: `${prefix} Album`,
      kind: "ALBUM",
      edition: "STANDARD",
      newFamily: {
        slug: `${prefix}-family`,
        title: `${prefix} Family`,
        publish: true,
      },
      artistIds: [artist.id],
      releaseDate: "2025-01-01",
      effectiveFrom: "2025-01-01",
      spotifyUrl: "https://open.spotify.com/album/fictional?si=fixture",
      soundcloudUrl: "https://soundcloud.com/fictional/sets/album",
      artworkRef: "fictional-placeholder",
      publish: true,
      tracks: [
        {
          trackId: existing.id,
          disc: 1,
          position: 2,
          primaryAttribution: true,
        },
        {
          disc: 1,
          position: 1,
          primaryAttribution: true,
          newTrack: {
            slug: `${prefix}-new-track`,
            title: `${prefix} New Track`,
            publish: true,
          },
        },
      ],
    },
  });
  const release = await request("GET", `/releases/${released.id}`);
  assert.equal(release.spotifyUrl, "https://open.spotify.com/album/fictional");
  assert.deepEqual(
    release.tracks.map(({ position }) => position),
    [1, 2],
  );
  const inline = await request("GET", `/tracks/${release.tracks[0].trackId}`);
  assert.equal(inline.artists[0].id, artist.id);
  assert.equal(inline.attributions[0].familyId, released.familyId);
  assert.equal(inline.attributions[0].effectiveFrom, "2025-01-01");
  const detail = await request("GET", `/tracks/${existing.id}`);
  assert.equal(detail.isrc, isrc);
  assert.equal(detail.releaseDate, "2025-01-01");
  assert.equal(detail.explicit, true);
  const credited = await request(
    "GET",
    `/tracks?artistId=${artist.id}&sort=name-desc`,
  );
  assert.deepEqual(
    credited.items.map(({ id }) => id),
    [inline.id, existing.id],
  );

  const recording = {
    trackId: existing.id,
    platform: "SPOTIFY",
    externalId: `${prefix}-spotify`,
    effectiveFrom: "2025-01-01",
    url: "https://open.spotify.com/track/fictional",
  };
  await request("POST", "/track-recordings", { status: 201, body: recording });
  await request("POST", "/track-recordings", {
    status: 201,
    body: {
      ...recording,
      platform: "SOUNDCLOUD",
      externalId: `${prefix}-soundcloud`,
      url: "https://soundcloud.com/fictional/track",
    },
  });
  await request("POST", "/track-recordings", {
    status: 409,
    body: { ...recording, trackId: inline.id },
  });
  const afterRecording = await request("GET", `/tracks/${existing.id}`);
  assert.deepEqual(
    afterRecording.recordings.map(({ platform }) => platform).sort(),
    ["SOUNDCLOUD", "SPOTIFY"],
  );

  await request("PATCH", `/releases/${released.id}`, {
    status: 409,
    body: { tracks: [{ trackId: existing.id, disc: 1, position: 1 }] },
  });
  assert.equal(
    (await request("GET", `/releases/${released.id}`)).tracks.length,
    2,
  );
});

test("guest catalogue associations expose visible records and approved fields", async () => {
  const artist = await request("POST", "/artists", {
    status: 201,
    body: {
      slug: `${prefix}-public-credit`,
      displayName: `${prefix} Public Credit`,
      artworkRef: "fictional-placeholder",
      profiles: [
        {
          platform: "spotify",
          url: `https://open.spotify.com/artist/${prefix.slice(-8)}?si=private#notes`,
        },
      ],
      publish: true,
    },
  });
  const draftArtist = await request("POST", "/artists", {
    status: 201,
    body: {
      slug: `${prefix}-draft-credit`,
      displayName: `${prefix} Draft Credit`,
    },
  });
  const draftTrack = await request("POST", "/tracks", {
    status: 201,
    body: {
      slug: `${prefix}-draft-song`,
      title: `${prefix} Draft Song`,
      artistIds: [artist.id],
    },
  });
  const released = await request("POST", "/releases/register", {
    status: 201,
    body: {
      slug: `${prefix}-public-release`,
      title: `${prefix} Public Release`,
      kind: "EP",
      newFamily: {
        slug: `${prefix}-public-family`,
        title: `${prefix} Public Family`,
        publish: true,
      },
      artistIds: [artist.id],
      releaseDate: "2025-01-01",
      spotifyUrl: `https://open.spotify.com/album/${prefix.slice(-8)}?si=private#notes`,
      artworkRef: "fictional-placeholder",
      publish: true,
      tracks: ["One", "Two"].map((name, position) => ({
        disc: 1,
        position: position + 1,
        newTrack: {
          slug: `${prefix}-public-${name.toLowerCase()}`,
          title: `${prefix} Public ${name}`,
          publish: true,
        },
      })),
    },
  });
  async function guest(path, status = 200) {
    const result = await fixture.request("GET", "/api/v1" + path);
    assert.equal(result.statusCode, status, result.body);
    assert.match(result.headers["cache-control"], /no-store/);
    return result.json();
  }
  const profile = await guest(`/artists/${artist.id}`);
  assert.equal(profile.artworkRef, "fictional-placeholder");
  assert.deepEqual(profile.profiles, [
    {
      platform: "spotify",
      url: `https://open.spotify.com/artist/${prefix.slice(-8)}`,
    },
  ]);
  const first = await guest(`/artists/${artist.id}/tracks?limit=1`);
  assert.equal(first.nextOffset, 1);
  const second = await guest(
    `/artists/${artist.id}/tracks?offset=${first.nextOffset}&limit=1`,
  );
  assert.equal(second.nextOffset, null);
  assert.deepEqual(
    [first.items[0].title, second.items[0].title],
    [`${prefix} Public One`, `${prefix} Public Two`],
  );
  assert.deepEqual(Object.keys(first.items[0]).sort(), ["id", "slug", "title"]);
  await guest(`/artists/${artist.id}/tracks?limit=51`, 400);
  await guest(`/artists/${draftArtist.id}/tracks`, 404);
  await guest(`/tracks/${draftTrack.id}/releases`, 404);
  const song = await guest(`/tracks/${first.items[0].id}`);
  assert.equal(song.artists[0].id, artist.id);
  const associations = await guest(`/tracks/${first.items[0].id}/releases`);
  assert.deepEqual(
    associations.items.map(({ id }) => id),
    [released.id],
  );
  const release = await guest(`/releases/${released.id}`);
  assert.equal(release.artworkRef, "fictional-placeholder");
  assert.deepEqual(release.platformLinks, [
    {
      platform: "SPOTIFY",
      url: `https://open.spotify.com/album/${prefix.slice(-8)}`,
    },
  ]);
  assert.deepEqual((await guest(`/search?q=${prefix}+Draft`)).tracks.items, []);
});

test("a failed complete release leaves no partial family or inline track", async () => {
  const slug = `${prefix}-rollback`;
  const body = {
    slug,
    title: "Fictional invalid release",
    kind: "EP",
    newFamily: { slug, title: "Fictional new family" },
    tracks: [
      {
        disc: 1,
        position: 1,
        newTrack: { slug, title: "Fictional inline track" },
      },
      { disc: 1, position: 2, trackId: randomUUID() },
    ],
  };
  await request("POST", "/releases/register", { body, status: 404 });
  for (const entity of ["tracks", "release-families", "releases"]) {
    const result = await request("GET", `/${entity}?q=${slug}`);
    assert.deepEqual(result.items, []);
  }
  await request("POST", "/releases/register", {
    status: 400,
    body: {
      ...body,
      tracks: [{ disc: 1, position: 0, trackId: randomUUID() }],
    },
  });
});
