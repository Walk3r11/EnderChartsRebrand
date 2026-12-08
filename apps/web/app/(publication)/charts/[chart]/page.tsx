import { publicationCanonical } from "../../../../lib/site-indexing";
import { notFound } from "next/navigation";
import { CHARTS, isChartKey } from "../../../../lib/public-api";
import { ChartPage, type PublicationQuery } from "../../_components/chart-page";

type Props = {
  params: Promise<{ chart: string }>;
  searchParams: Promise<PublicationQuery>;
};

export async function generateMetadata({ params }: Props) {
  const { chart } = await params;
  return {
    ...publicationCanonical(`/charts/${chart}`),
    title: isChartKey(chart)
      ? `${CHARTS[chart].name} | EnderCharts`
      : "Chart not found | EnderCharts",
  };
}

export default async function LatestChart({ params, searchParams }: Props) {
  const { chart } = await params;
  if (!isChartKey(chart)) notFound();
  return <ChartPage chart={chart} query={await searchParams} />;
}
