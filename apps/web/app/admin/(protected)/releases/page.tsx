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
  return (
    <Releases
      initialId={catalogueQuery(query.id)}
      artistId={catalogueQuery(query.artistId)}
    />
  );
}
