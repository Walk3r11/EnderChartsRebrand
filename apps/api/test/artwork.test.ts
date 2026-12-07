import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdtemp,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Fastify from "fastify";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { optimizeArtwork } from "../src/artwork/image.js";
import { registerArtworkUpload } from "../src/artwork/routes.js";
import type { ArtworkService } from "../src/artwork/service.js";
import {
  artworkSettings,
  LocalArtworkStorage,
} from "../src/artwork/storage.js";

const background = { r: 23, g: 56, b: 121 };

async function raster(width: number, height: number) {
  return sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer();
}

describe("artwork processing", () => {
  it("reserves one incoming upload slot and releases it when processing completes", async () => {
    const server = Fastify();
    let markStarted!: () => void;
    let allowFinish!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const finished = new Promise<void>((resolve) => {
      allowFinish = resolve;
    });
    const service = {
      context: { authorize: async () => undefined },
      settings: { uploadLimit: 128 * 1024 },
      async upload() {
        markStarted();
        await finished;
        return { status: "staged" };
      },
    } as unknown as ArtworkService;
    registerArtworkUpload(server, service);
    await server.ready();
    const request = {
      method: "POST" as const,
      url:
        "/api/v1/admin/artwork/uploads?kind=artist&slot=photo&id=" +
        randomUUID(),
      headers: { "content-type": "application/octet-stream" },
      payload: await raster(96, 96),
    };
    try {
      const initial = server.inject(request);
      await started;
      expect((await server.inject(request)).statusCode).toBe(503);
      allowFinish();
      expect((await initial).statusCode).toBe(201);
      expect((await server.inject(request)).statusCode).toBe(201);
    } finally {
      allowFinish();
      await server.close();
    }
  });

  it("orients and crops the upload, then strips metadata from six responsive variants", async () => {
    const original = await sharp({
      create: { width: 960, height: 1440, channels: 3, background },
    })
      .withExif({ IFD0: { Artist: "Private fixture metadata" } })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    expect((await sharp(original).metadata()).orientation).toBe(6);
    expect((await sharp(original).metadata()).exif).toBeDefined();

    const output = await optimizeArtwork(original, 2_000_000, {
      x: 0.05,
      y: 0.1,
      w: 0.9,
      h: 0.75,
    });
    expect([output.width, output.height]).toEqual([1296, 720]);
    expect(
      output.variants.map(({ width, format }) => `${width}.${format}`),
    ).toEqual([
      "320.webp",
      "320.avif",
      "640.webp",
      "640.avif",
      "1280.webp",
      "1280.avif",
    ]);
    for (const { width, format, bytes } of output.variants) {
      const metadata = await sharp(bytes).metadata();
      expect(metadata.width).toBe(width);
      expect(metadata.height).toBe(Math.round((720 * width) / 1296));
      expect(metadata.format).toBe(format === "webp" ? "webp" : "heif");
      if (format === "avif") expect(metadata.compression).toBe("av1");
      expect(metadata.exif).toBeUndefined();
      expect(metadata.orientation).toBeUndefined();
      expect(metadata.icc).toBeUndefined();
    }
  }, 15_000);

  it("rejects unsupported, truncated, oversized, animated, and invalid cropped input", async () => {
    const image = await raster(128, 96);
    const frameBytes = 48 * 48 * 4;
    const frames = Buffer.concat([
      Buffer.alloc(frameBytes, 127),
      Buffer.alloc(frameBytes, 255),
    ]);
    const animation = await sharp(frames, {
      raw: { width: 48, height: 96, channels: 4, pageHeight: 48 },
    })
      .webp({ delay: [80, 80] })
      .toBuffer();
    expect((await sharp(animation).metadata()).pages).toBe(2);

    const cases = [
      () =>
        optimizeArtwork(
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
          1_000_000,
        ),
      () => optimizeArtwork(image.subarray(0, 24), 1_000_000),
      () => optimizeArtwork(image, 11_000),
      () => optimizeArtwork(animation, 1_000_000),
      () => optimizeArtwork(image, 1_000_000, { x: 0.6, y: 0, w: 0.7, h: 0.7 }),
      () => optimizeArtwork(image, 1_000_000, { x: 0, y: 0, w: 0.1, h: 0.1 }),
    ];
    for (const pending of cases)
      await expect(pending()).rejects.toMatchObject({ status: 422 });
  });

  it("keeps small input pixels at their native dimensions", async () => {
    const input = await raster(128, 96);
    const { variants } = await optimizeArtwork(input, 1_000_000);
    for (const { bytes } of variants) {
      const metadata = await sharp(bytes).metadata();
      expect([metadata.width, metadata.height]).toEqual([128, 96]);
    }
  });
});

describe("local artwork storage", () => {
  it("keeps private files, rejects unsafe names and symlinks, and removes expired candidates", async () => {
    const root = await mkdtemp(join(tmpdir(), "endercharts-artwork-test-"));
    const storage = new LocalArtworkStorage(root);
    const id = randomUUID();
    const bytes = Buffer.from("example fixture bytes");
    try {
      await expect(
        storage.quarantine("../private-file", bytes),
      ).rejects.toThrow(TypeError);
      await storage.quarantine(id, bytes);
      await storage.write(id, [{ width: 320, format: "webp", bytes }]);
      const raw = join(root, "quarantine", `${id}.upload`);
      const variant = join(root, "variants", id, "320.webp");
      expect((await lstat(raw)).mode & 0o777).toBe(0o600);
      expect((await lstat(variant)).mode & 0o777).toBe(0o600);
      expect((await lstat(join(root, "variants", id))).mode & 0o777).toBe(
        0o700,
      );
      expect(await storage.read(id, 320, "webp")).toEqual(bytes);
      await expect(storage.quarantine(id, bytes)).rejects.toMatchObject({
        code: "EEXIST",
      });
      const outside = join(root, "private-photo.txt");
      await writeFile(outside, bytes);
      await rm(variant);
      await symlink(outside, variant);
      await expect(storage.read(id, 320, "webp")).rejects.toThrow();

      const old = new Date(Date.now() - 2 * 86_400_000);
      await utimes(raw, old, old);
      expect(await storage.candidates("quarantine", new Date(), 2)).toEqual([
        id,
      ]);
      await storage.remove(id, "quarantine");
      await expect(lstat(raw)).rejects.toMatchObject({ code: "ENOENT" });
      await storage.remove(id, "variants");
      expect((await lstat(outside)).isFile()).toBe(true);
    } finally {
      await storage.close();
      await rm(root, { recursive: true, force: true });
    }
  });

  it("validates local root and configured bounds before processing", () => {
    expect(artworkSettings({}).uploadLimit).toBe(6 * 1024 * 1024);
    expect(() =>
      artworkSettings({ ARTWORK_STORAGE_ROOT: "relative/data" }),
    ).toThrow();
    expect(() => artworkSettings({ ARTWORK_STORAGE_ROOT: "/" })).toThrow();
    expect(() =>
      artworkSettings({ ARTWORK_MAX_UPLOAD_BYTES: "99999999999" }),
    ).toThrow();
    expect(() =>
      artworkSettings({ ARTWORK_MAX_PIXELS: "not a number" }),
    ).toThrow();
  });
});
