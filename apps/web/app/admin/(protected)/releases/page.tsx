import { catalogueQuery } from "../../_components/queries";
import { Releases } from "./releases";

export default async function ReleasesPage({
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
    <Releases
      key={`${initialId ?? ""}:${artistId ?? ""}`}
      initialId={initialId}
      artistId={artistId}
    />
  );
}
