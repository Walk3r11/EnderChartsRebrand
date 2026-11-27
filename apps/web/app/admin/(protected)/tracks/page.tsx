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
  return (
    <Tracks
      initialId={catalogueQuery(query.id)}
      artistId={catalogueQuery(query.artistId)}
    />
  );
}
