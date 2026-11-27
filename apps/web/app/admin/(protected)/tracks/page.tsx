import { catalogueQuery } from "../../_components/queries";
import { Tracks } from "./tracks";

export default async function TracksPage({
  searchParams,
}: {
  searchParams: Promise<{
    id?: string | string[];
    artistId?: string | string[];
  }>;
}) {
  const query = await searchParams;
  const initialId = catalogueQuery(query.id);
  const artistId = catalogueQuery(query.artistId);
  return (
    <Tracks
      key={`${initialId ?? ""}:${artistId ?? ""}`}
      initialId={initialId}
      artistId={artistId}
    />
  );
}
