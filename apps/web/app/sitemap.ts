import type { MetadataRoute } from "next";
import { CHARTS, getArchive, type ChartKey } from "../lib/public-api";
import { indexableOrigin } from "../lib/site-indexing";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = indexableOrigin();
  if (!origin) return [];
  const charts = Object.keys(CHARTS) as ChartKey[];
  const paths = [
    "/",
    "/archive",
    "/methodology",
    ...charts.map((chart) => `/charts/${chart}`),
  ];
  const archives = await Promise.all(
    charts.map((chart) => getArchive(chart, { limit: 50 })),
  );
  for (const [index, result] of archives.entries()) {
    if (result.status !== "ok") continue;
    for (const { date } of result.data.items) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(date))
        paths.push(`/charts/${charts[index]}/${date}`);
    }
  }
  return paths.map((path) => ({ url: new URL(path, origin).href }));
}
