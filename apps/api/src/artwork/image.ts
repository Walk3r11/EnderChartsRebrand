import { UnprocessableEntityException } from "@nestjs/common";
import sharp from "sharp";
import { artworkWidths, type ArtworkVariant } from "./storage.js";

export type ArtworkCrop = { x: number; y: number; w: number; h: number };

function isRaster(bytes: Buffer) {
  return (
    bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff])) ||
    bytes
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ||
    (bytes.toString("ascii", 0, 4) === "RIFF" &&
      bytes.toString("ascii", 8, 12) === "WEBP") ||
    (bytes.toString("ascii", 4, 8) === "ftyp" &&
      bytes.toString("ascii", 8, 12) === "avif")
  );
}

function cropRectangle(width: number, height: number, crop?: ArtworkCrop) {
  if (!crop) return { left: 0, top: 0, width, height };
  if (
    ![crop.x, crop.y, crop.w, crop.h].every(
      (v) => Number.isFinite(v) && v >= 0 && v <= 1,
    ) ||
    crop.x + crop.w > 1 + 1e-9 ||
    crop.y + crop.h > 1 + 1e-9
  )
    throw new UnprocessableEntityException();
  const left = Math.floor(width * crop.x);
  const top = Math.floor(height * crop.y);
  return {
    left,
    top,
    width: Math.min(width - left, Math.floor(width * crop.w)),
    height: Math.min(height - top, Math.floor(height * crop.h)),
  };
}

export async function optimizeArtwork(
  bytes: Buffer,
  pixelLimit: number,
  crop?: ArtworkCrop,
) {
  if (!isRaster(bytes)) throw new UnprocessableEntityException();
  try {
    const image = sharp(bytes, {
      limitInputPixels: pixelLimit,
      failOn: "warning",
      animated: false,
    });
    const metadata = await image.metadata();
    const { width, height } = metadata.autoOrient;
    if (
      !["jpeg", "png", "webp", "heif"].includes(metadata.format) ||
      (metadata.format === "heif" && metadata.compression !== "av1") ||
      (metadata.pages ?? 1) !== 1 ||
      !width ||
      !height ||
      width * height > pixelLimit
    )
      throw new UnprocessableEntityException();
    const area = cropRectangle(width, height, crop);
    if (Math.min(area.width, area.height) < 32)
      throw new UnprocessableEntityException();

    const variants: ArtworkVariant[] = [];
    for (const width of artworkWidths) {
      const resized = image
        .clone()
        .autoOrient()
        .extract(area)
        .resize({ width, withoutEnlargement: true });
      variants.push({
        width,
        format: "webp",
        bytes: await resized
          .clone()
          .webp({ quality: 82, effort: 3 })
          .toBuffer(),
      });
      variants.push({
        width,
        format: "avif",
        bytes: await resized.avif({ quality: 51, effort: 3 }).toBuffer(),
      });
    }
    return { width: area.width, height: area.height, variants };
  } catch {
    throw new UnprocessableEntityException("Invalid artwork image");
  }
}

export function limitSharpResources() {
  sharp.cache({ memory: 32, files: 0, items: 20 });
  sharp.concurrency(1);
}
