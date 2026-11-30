import { constants, type Dir } from "node:fs";
import { lstat, mkdir, open, opendir, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import process from "node:process";

export const artworkWidths = [320, 640, 1280] as const;
export const artworkFormats = ["webp", "avif"] as const;
export type ArtworkWidth = (typeof artworkWidths)[number];
export type ArtworkFormat = (typeof artworkFormats)[number];
export type ArtworkVariant = {
  width: ArtworkWidth;
  format: ArtworkFormat;
  bytes: Buffer;
};
export type ArtworkStorageArea = "variants" | "quarantine";

export interface ArtworkStorage {
  quarantine(id: string, bytes: Buffer): Promise<void>;
  write(id: string, variants: readonly ArtworkVariant[]): Promise<void>;
  read(id: string, width: ArtworkWidth, format: ArtworkFormat): Promise<Buffer>;
  remove(id: string, area: ArtworkStorageArea): Promise<void>;
  candidates(
    area: ArtworkStorageArea,
    olderThan: Date,
    limit: number,
  ): Promise<string[]>;
  close(): Promise<void>;
}

const MiB = 1024 * 1024;
export const defaultUploadLimit = 6 * MiB;
const maximumVariantBytes = 8 * MiB;
const artworkId =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

function integer(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
) {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (
    !/^[0-9]+$/.test(value) ||
    !Number.isSafeInteger(number) ||
    number < min ||
    number > max
  )
    throw new Error("Invalid artwork limit");
  return number;
}

export function artworkSettings(env: NodeJS.ProcessEnv = process.env) {
  const configuredRoot = env.ARTWORK_STORAGE_ROOT;
  if (configuredRoot !== undefined && !isAbsolute(configuredRoot))
    throw new Error("Artwork storage root must be absolute");
  const root = configuredRoot ?? resolve(".endercharts/artwork");
  if (resolve(root) === "/") throw new Error("Invalid artwork storage root");
  return {
    root,
    uploadLimit: integer(
      env.ARTWORK_MAX_UPLOAD_BYTES,
      defaultUploadLimit,
      128 * 1024,
      12 * MiB,
    ),
    storageLimit: integer(
      env.ARTWORK_MAX_STORAGE_BYTES,
      1024 * MiB,
      16 * MiB,
      128 * 1024 * MiB,
    ),
    pixelLimit: integer(
      env.ARTWORK_MAX_PIXELS,
      16_000_000,
      1_000_000,
      40_000_000,
    ),
    autoCleanup: Boolean(configuredRoot),
  };
}

export type ArtworkSettings = ReturnType<typeof artworkSettings>;

function notFound(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === "ENOENT";
}

function key(id: string): string {
  if (!artworkId.test(id))
    throw new TypeError("Invalid artwork storage identifier");
  return id;
}

export class LocalArtworkStorage implements ArtworkStorage {
  private readonly cursors = new Map<ArtworkStorageArea, Dir>();
  private initialized: Promise<void> | undefined;

  constructor(private readonly root: string) {
    if (!isAbsolute(root))
      throw new TypeError("Artwork storage root must be absolute");
  }

  private ready() {
    this.initialized ??= this.prepare().catch((error: unknown) => {
      this.initialized = undefined;
      throw error;
    });
    return this.initialized;
  }

  private async prepare() {
    for (const path of [
      this.root,
      join(this.root, "quarantine"),
      join(this.root, "variants"),
    ]) {
      await mkdir(path, { mode: 0o700, recursive: true });
      if (!(await lstat(path)).isDirectory())
        throw new Error("Invalid artwork storage directory");
    }
  }

  private path(area: ArtworkStorageArea, id: string) {
    return join(
      this.root,
      area,
      key(id) + (area === "quarantine" ? ".upload" : ""),
    );
  }

  async quarantine(id: string, bytes: Buffer) {
    await this.ready();
    await writeFile(this.path("quarantine", id), bytes, {
      flag: "wx",
      mode: 0o600,
    });
  }

  async write(id: string, variants: readonly ArtworkVariant[]) {
    await this.ready();
    const directory = this.path("variants", id);
    await mkdir(directory, { mode: 0o700 });
    for (const variant of variants) {
      if (
        variant.bytes.length < 1 ||
        variant.bytes.length > maximumVariantBytes
      )
        throw new Error("Artwork variant exceeds bounds");
      await writeFile(
        join(directory, variant.width + "." + variant.format),
        variant.bytes,
        { flag: "wx", mode: 0o600 },
      );
    }
  }

  async read(id: string, width: ArtworkWidth, format: ArtworkFormat) {
    await this.ready();
    const directory = this.path("variants", id);
    if (!(await lstat(directory)).isDirectory())
      throw new Error("Invalid variant directory");
    const handle = await open(
      join(directory, width + "." + format),
      constants.O_RDONLY | constants.O_NOFOLLOW,
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size < 1 || stat.size > maximumVariantBytes)
        throw new Error("Invalid stored variant");
      return await handle.readFile();
    } finally {
      await handle.close();
    }
  }

  async remove(id: string, area: ArtworkStorageArea) {
    await this.ready();
    await rm(this.path(area, id), {
      recursive: area === "variants",
      force: true,
    });
  }

  async candidates(area: ArtworkStorageArea, olderThan: Date, limit: number) {
    await this.ready();
    let directory = this.cursors.get(area);
    if (!directory) {
      directory = await opendir(join(this.root, area), { bufferSize: 24 });
      this.cursors.set(area, directory);
    }
    const results: string[] = [];
    for (let scanned = 0; scanned < limit * 8; scanned++) {
      const entry = await directory.read();
      if (!entry) {
        await directory.close();
        this.cursors.delete(area);
        break;
      }
      const id =
        area === "variants"
          ? entry.name
          : entry.name.endsWith(".upload")
            ? entry.name.slice(0, -7)
            : "";
      if (
        !artworkId.test(id) ||
        (area === "variants" ? !entry.isDirectory() : !entry.isFile())
      )
        continue;
      const path = this.path(area, id);
      const mtime = await lstat(path).then(
        (stat) => stat.mtimeMs,
        (error: unknown) => {
          if (!notFound(error)) throw error;
          return Infinity;
        },
      );
      if (mtime < olderThan.valueOf()) results.push(id);
      if (results.length >= limit) break;
    }
    return results;
  }

  async close() {
    await Promise.all(
      Array.from(this.cursors.values(), (directory) => directory.close()),
    );
    this.cursors.clear();
  }
}
