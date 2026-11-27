type ArtworkProps = {
  title: string;
  kind?: "track" | "release" | "release-family" | "artist";
  artworkRef?: string | null;
  className?: string;
};

export function Artwork({
  title,
  kind = "track",
  artworkRef,
  className,
}: ArtworkProps) {
  return (
    <span
      role="img"
      aria-label={
        artworkRef === "fictional-placeholder"
          ? `Fictional artwork for ${title}`
          : `Artwork unavailable for ${title}`
      }
      className={className ? `ec-artwork ${className}` : "ec-artwork"}
      data-kind={kind}
    />
  );
}
