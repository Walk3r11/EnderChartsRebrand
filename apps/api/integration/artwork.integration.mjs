import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { URL, URLSearchParams } from "node:url";
import { randomBytes, randomUUID } from "node:crypto";
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { openApiFixture, openDatabase, origin } from "./fixture.mjs";

const admin = "/api/v1/admin/artwork";
const publicAsset = "/api/v1/artwork";
const publicCatalog = "/api/v1";
const variants = [320, 640, 1280]
  .flatMap((width) => ["webp", "avif"].map((format) => `${width}.${format}`))
  .sort();
const uploadLimit = 128 * 1024;

function fixtureUrls() {
  const owner = process.env.ARTWORK_TEST_DATABASE_URL;
  const application = process.env.ARTWORK_TEST_APP_DATABASE_URL;
  assert.ok(
    owner && application,
    "Configure ARTWORK_TEST_DATABASE_URL and ARTWORK_TEST_APP_DATABASE_URL for an isolated migrated fixture",
  );
  for (const url of [owner, application]) {
    const parsed = new URL(url);
    assert.match(parsed.pathname, /^\/endercharts_fixture_artwork_[a-z0-9_]+$/);
    assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(parsed.hostname));
  }
  return { owner, application };
}

function status(response, expected) {
  assert.equal(
    response.statusCode,
    expected,
    response.headers["content-type"]?.startsWith("image/")
      ? "unexpected image response"
      : response.body,
  );
  return response;
}

function privateResponse(response) {
  assert.match(response.headers["cache-control"] ?? "", /private, no-store/);
  assert.equal(response.headers["x-content-type-options"], "nosniff");
}

function query(kind, id, slot, crop) {
  return new URLSearchParams({ kind, id, slot, ...crop }).toString();
}

function art(color) {
  return sharp({
    create: { width: 1400, height: 900, channels: 3, background: color },
  })
    .withExif({ IFD0: { Artist: "Private artwork fixture details" } })
    .jpeg()
    .toBuffer();
}

async function pathMissing(path) {
  await assert.rejects(lstat(path), { code: "ENOENT" });
}

test(
  "artwork lifecycle on PostgreSQL and the restricted API role",
  { timeout: 60_000 },
  async (t) => {
    const urls = fixtureUrls();
    const root = await mkdtemp(
      join(tmpdir(), "endercharts-artwork-integration-"),
    );
    const prior = Object.fromEntries(
      ["ARTWORK_STORAGE_ROOT", "ARTWORK_MAX_UPLOAD_BYTES"].map((key) => [
        key,
        process.env[key],
      ]),
    );
    process.env.ARTWORK_STORAGE_ROOT = root;
    process.env.ARTWORK_MAX_UPLOAD_BYTES = String(uploadLimit);
    let fixture;
    let db;
    t.after(async () => {
      await fixture?.close();
      await db?.$disconnect();
      for (const [key, value] of Object.entries(prior)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
      await rm(root, { recursive: true, force: true });
    });
    fixture = await openApiFixture(urls.application, "artwork", {
      fixtureOwnerUrl: urls.owner,
    });
    db = openDatabase(urls.owner);
    const [operator, moderator, ordinary] = await Promise.all([
      fixture.provision({ role: "administrator" }),
      fixture.provision({ role: "moderator" }),
      fixture.provision({ role: "user" }),
    ]);
    const suffix = randomBytes(5).toString("hex");
    const [artist, family, track] = await Promise.all([
      db.artist.create({
        data: {
          slug: `artwork-${suffix}-artist`,
          displayName: `Light Fixture ${suffix}`,
          publishedAt: new Date(),
        },
      }),
      db.releaseFamily.create({
        data: {
          slug: `artwork-${suffix}-family`,
          title: `Blue Hours ${suffix}`,
          publishedAt: new Date(),
        },
      }),
      db.track.create({
        data: {
          slug: `artwork-${suffix}-track`,
          title: `Star Voice ${suffix}`,
          publishedAt: new Date(),
        },
      }),
    ]);
    const release = await db.release.create({
      data: {
        familyId: family.id,
        slug: `artwork-${suffix}-release`,
        title: family.title,
        kind: "ALBUM",
        trackListing: {
          create: { trackId: track.id, discNumber: 1, trackNumber: 1 },
        },
        releaseDate: new Date("2026-01-02"),
        publishedAt: new Date(),
      },
    });
    await db.releaseTrackAttribution.create({
      data: {
        trackId: track.id,
        familyId: family.id,
        effectiveFrom: new Date("2026-01-02"),
      },
    });
    const subject = query("artist", artist.id, "photo");
    const artistPath = `${publicCatalog}/artists/${artist.id}`;
    const upload = (
      payload,
      {
        target = subject,
        cookie,
        requestOrigin = origin,
        contentType = "application/octet-stream",
      } = {},
    ) =>
      fixture.app.inject({
        method: "POST",
        url: `${admin}/uploads?${target}`,
        headers: {
          "content-type": contentType,
          ...(requestOrigin === null ? {} : { origin: requestOrigin }),
          ...(cookie ? { cookie } : {}),
        },
        payload,
      });
    const staged = (bytes, target = subject) =>
      upload(bytes, { target, cookie: operator.cookie });
    const read = (path, cookie, headers) =>
      fixture.request("GET", path, { cookie, headers });
    const approved = (id, cookie = operator.cookie, headers) =>
      fixture.request("POST", `${admin}/${id}/approve`, {
        cookie,
        headers,
        body: { confirmed: true, rightsRef: `Fictional ownership ${suffix}` },
      });
    const remove = (id, cookie = operator.cookie, headers) =>
      fixture.request("DELETE", `${admin}/${id}`, {
        cookie,
        headers,
        body: { confirmed: true },
      });
    const visiblePath = (id, width = 320, format = "webp") =>
      `${publicAsset}/${id}/${width}/${format}`;
    const blue = await art({ r: 28, g: 64, b: 137 });
    const orange = await art({ r: 165, g: 72, b: 39 });
    let first;
    let second;
    let firstEtag;

    await t.test(
      "requires trusted origin and staff grants and bounds the scoped upload parser",
      async () => {
        privateResponse(status(await read(`${admin}?${subject}`), 401));
        status(await read(`${admin}?${subject}`, ordinary.cookie), 403);
        const listing = status(
          await read(`${admin}?${subject}`, moderator.cookie),
          200,
        );
        privateResponse(listing);
        assert.deepEqual(listing.json().items, []);
        assert.equal(listing.json().maxUploadBytes, uploadLimit);

        status(await upload(blue), 401);
        status(await upload(blue, { cookie: moderator.cookie }), 403);
        status(
          await upload(blue, { cookie: operator.cookie, requestOrigin: null }),
          403,
        );
        privateResponse(
          status(
            await upload(blue, {
              cookie: operator.cookie,
              requestOrigin: "https://other.example.test",
            }),
            403,
          ),
        );
        status(
          await upload(blue, {
            cookie: operator.cookie,
            contentType: "image/jpeg",
          }),
          415,
        );
        status(await staged(Buffer.alloc(uploadLimit + 1)), 413);
        status(await staged(Buffer.from("<svg/>")), 422);
        status(await staged(blue, query("artist", artist.id, "cover")), 400);
        status(await staged(blue, `${subject}&x=0.5`), 400);
        status(await staged(blue, query("artist", randomUUID(), "photo")), 404);

        assert.equal(
          await db.artworkAsset.count({ where: { artistId: artist.id } }),
          0,
        );
        assert.deepEqual(await readdir(join(root, "quarantine")), []);
        assert.deepEqual(await readdir(join(root, "variants")), []);
      },
    );

    await t.test(
      "stages private crop output and approves rights-backed optimized variants",
      async () => {
        const receipt = status(
          await staged(blue, `${subject}&x=0.02&y=0.1&w=0.95&h=0.8`),
          201,
        );
        privateResponse(receipt);
        first = receipt.json().id;
        assert.deepEqual(
          [receipt.json().status, receipt.json().width, receipt.json().height],
          ["staged", 1330, 720],
        );
        assert.deepEqual(
          (await readdir(join(root, "variants", first))).sort(),
          variants,
        );
        assert.deepEqual(await readdir(join(root, "quarantine")), []);
        assert.equal(
          status(await read(artistPath), 200).json().artworkRef,
          null,
        );
        status(await read(visiblePath(first)), 404);
        status(await read(`${admin}/${first}/preview/320/webp`), 401);
        status(
          await read(`${admin}/${first}/preview/320/webp`, ordinary.cookie),
          403,
        );
        const preview = status(
          await read(`${admin}/${first}/preview/640/avif`, moderator.cookie),
          200,
        );
        privateResponse(preview);
        assert.equal(preview.headers["content-type"], "image/avif");
        const privateMetadata = await sharp(preview.rawPayload).metadata();
        assert.equal(privateMetadata.width, 640);
        assert.equal(privateMetadata.exif, undefined);
        status(await approved(first, moderator.cookie), 403);
        status(
          await approved(first, operator.cookie, {
            origin: "https://other.example.test",
          }),
          403,
        );
        status(
          await fixture.request("POST", `${admin}/${first}/approve`, {
            cookie: operator.cookie,
            body: { confirmed: false, rightsRef: "fiction" },
          }),
          400,
        );
        assert.equal(
          status(await approved(first), 200).json().status,
          "active",
        );
        const photo = status(await read(visiblePath(first)), 200);
        assert.equal(photo.headers["content-type"], "image/webp");
        assert.equal(
          photo.headers["cache-control"],
          "public, max-age=0, must-revalidate",
        );
        assert.equal(photo.headers["x-content-type-options"], "nosniff");
        firstEtag = photo.headers.etag;
        assert.equal(typeof firstEtag, "string");
        assert.equal(
          status(await read(artistPath), 200).json().artworkRef,
          first,
        );
        assert.match(
          status(await read(visiblePath(first, 1280, "avif")), 200).headers[
            "content-type"
          ],
          /image\/avif/,
        );
        const conditional = status(
          await read(visiblePath(first), undefined, {
            "if-none-match": `W/${firstEtag}`,
          }),
          304,
        );
        assert.equal(conditional.rawPayload.length, 0);
        status(await read(visiblePath(first, 329)), 400);
        status(await read(`/quarantine/${first}.upload`), 404);
      },
    );

    await t.test(
      "preserves published artwork if a staged variant is missing and invalidates old validators on replacement",
      async () => {
        second = status(await staged(orange), 201).json().id;
        const readyFile = join(root, "variants", second, "1280.avif");
        const saved = join(root, "test-backup.avif");
        await copyFile(readyFile, saved);
        await rm(readyFile);
        status(await approved(second), 409);
        status(
          await read(visiblePath(first), undefined, {
            "if-none-match": firstEtag,
          }),
          304,
        );
        assert.equal(
          status(await read(artistPath), 200).json().artworkRef,
          first,
        );
        status(await read(visiblePath(second)), 404);
        await copyFile(saved, readyFile);
        await chmod(readyFile, 0o600);
        await rm(saved);

        assert.equal(
          status(await approved(second), 200).json().status,
          "active",
        );
        const revoked = status(
          await read(visiblePath(first), undefined, {
            "if-none-match": firstEtag,
          }),
          404,
        );
        privateResponse(revoked);
        assert.equal(revoked.headers.etag, undefined);
        const current = status(
          await read(visiblePath(second), undefined, {
            "if-none-match": firstEtag,
          }),
          200,
        );
        assert.notEqual(current.headers.etag, firstEtag);
        assert.equal(
          status(await read(artistPath), 200).json().artworkRef,
          second,
        );
        const assets = status(
          await read(`${admin}?${subject}`, operator.cookie),
          200,
        ).json().items;
        assert.equal(assets.find(({ id }) => id === first).status, "retired");
        assert.equal(assets.find(({ id }) => id === second).status, "active");

        status(await remove(second, moderator.cookie), 403);
        status(await remove(second), 204);
        privateResponse(
          status(
            await read(visiblePath(second), undefined, {
              "if-none-match": current.headers.etag,
            }),
            404,
          ),
        );
        status(
          await read(`${admin}/${second}/preview/320/webp`, moderator.cookie),
          404,
        );
        assert.equal(
          status(await read(artistPath), 200).json().artworkRef,
          null,
        );
        assert.deepEqual(
          (await readdir(join(root, "variants", second))).sort(),
          variants,
        );
        const history = await db.adminAuditEvent.findMany({
          where: {
            entityType: "artwork_asset",
            entityId: { in: [first, second] },
          },
          select: { action: true, actorId: true },
        });
        assert.deepEqual(history.map(({ action }) => action).sort(), [
          "artwork.approve",
          "artwork.approve",
          "artwork.remove",
          "artwork.replace",
          "artwork.stage",
          "artwork.stage",
        ]);
        assert.ok(history.every(({ actorId }) => actorId === operator.id));
      },
    );

    await t.test(
      "inherits eligible cover artwork for release editions and attributions",
      async () => {
        const familyTarget = query("release-family", family.id, "cover");
        const coverId = status(await staged(blue, familyTarget), 201).json().id;
        status(await approved(coverId), 200);
        for (const path of [
          `${publicCatalog}/release-families/${family.id}`,
          `${publicCatalog}/releases/${release.id}`,
          `${publicCatalog}/tracks/${track.id}`,
        ]) {
          const detail = status(await read(path), 200).json();
          assert.equal(detail.artworkRef, coverId);
          assert.equal(detail.rightsRef, undefined);
        }
        const trackTarget = query("track", track.id, "cover");
        const custom = status(await staged(orange, trackTarget), 201).json().id;
        status(await approved(custom), 200);
        assert.equal(
          status(await read(`${publicCatalog}/tracks/${track.id}`), 200).json()
            .artworkRef,
          custom,
        );
        status(await remove(custom), 204);
        assert.equal(
          status(await read(`${publicCatalog}/tracks/${track.id}`), 200).json()
            .artworkRef,
          coverId,
        );
        status(await remove(coverId), 204);
      },
    );

    await t.test(
      "sweeps expired staged records and old orphan files while keeping recent files",
      async () => {
        const orphan = randomUUID();
        const orphanPath = join(root, "variants", orphan);
        const old = new Date(Date.now() - 10 * 86_400_000);
        const rawOrphan = join(root, "quarantine", `${randomUUID()}.upload`);
        const recent = join(root, "quarantine", `${randomUUID()}.upload`);
        await mkdir(orphanPath);
        await writeFile(
          join(orphanPath, "320.webp"),
          await readFile(join(root, "variants", second, "320.webp")),
        );
        await writeFile(rawOrphan, blue);
        await writeFile(recent, blue);
        await utimes(rawOrphan, old, old);
        await utimes(orphanPath, old, old);
        const expired = await db.artworkAsset.create({
          data: {
            artistId: artist.id,
            slot: "banner",
            width: 420,
            height: 220,
            bytes: 8n,
            createdAt: old,
          },
        });
        const response = await fixture.request("POST", `${admin}/cleanup`, {
          cookie: operator.cookie,
          body: { confirmed: true },
        });
        assert.deepEqual(status(response, 200).json(), {
          expired: 1,
          removed: 0,
          orphans: 2,
        });
        await pathMissing(rawOrphan);
        await pathMissing(orphanPath);
        assert.equal((await lstat(recent)).isFile(), true);
        assert.equal(
          (await db.artworkAsset.findUnique({ where: { id: expired.id } }))
            .status,
          "retired",
        );
      },
    );
  },
);
