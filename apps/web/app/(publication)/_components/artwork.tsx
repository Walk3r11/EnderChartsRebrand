type ArtworkProps = {
  title: string;
  kind?: "track" | "release" | "release-family" | "artist";
  artworkRef?: string | null | undefined;
  artworkWidth?: number | undefined;
  className?: string;
  banner?: boolean;
  decorative?: boolean;
  priority?: boolean;
  sizes?: string;
};

const variants = [320, 640, 1280] as const;

export function hasArtwork(
  reference: string | null | undefined,
): reference is string {
  return (
    !!reference &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reference)
  );
}

export function Artwork({
  title,
  kind = "track",
  artworkRef,
  artworkWidth,
  className,
  banner = false,
  decorative = false,
  priority = false,
  sizes = "4rem",
}: ArtworkProps) {
  const url = hasArtwork(artworkRef) ? `/api/v1/artwork/${artworkRef}` : null;
  const sources = variants.filter(
    (_, index) =>
      index === 0 || (artworkWidth ?? Infinity) > variants[index - 1]!,
  );
  const srcSet = (format: "avif" | "webp") =>
    sources
      .map(
        (size) =>
          `${url}/${size}/${format} ${Math.min(size, artworkWidth ?? size)}w`,
      )
      .join(", ");
  const label = banner ? "Banner" : "Artwork";
  return (
    <span
      role={decorative ? undefined : "img"}
      aria-hidden={decorative || undefined}
      aria-label={
        decorative
          ? undefined
          : url
            ? `${label} for ${title}`
            : artworkRef === "fictional-placeholder"
              ? `Fictional artwork for ${title}`
              : `Artwork unavailable for ${title}`
      }
      className={className ? `ec-artwork ${className}` : "ec-artwork"}
      data-kind={kind}
    >
      {url && (
        <picture>
          <source type="image/avif" srcSet={srcSet("avif")} sizes={sizes} />
          <img
            src={`${url}/320/webp`}
            srcSet={srcSet("webp")}
            sizes={sizes}
            loading={priority ? "eager" : "lazy"}
            fetchPriority={priority ? "high" : "auto"}
            decoding="async"
            alt=""
          />
        </picture>
      )}
    </span>
  );
}
