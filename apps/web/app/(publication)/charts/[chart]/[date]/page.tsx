import { publicationCanonical } from "../../../../../lib/site-indexing";
import { notFound } from "next/navigation";
import { CHARTS, isChartKey } from "../../../../../lib/public-api";
import { formatChartDate } from "../../../../../lib/public-format";
import {
  ChartPage,
  isChartDate,
  type PublicationQuery,
} from "../../../_components/chart-page";

type Props = {
  params: Promise<{ chart: string; date: string }>;
  searchParams: Promise<PublicationQuery>;
};

export async function generateMetadata({ params }: Props) {
  const { chart, date } = await params;
  return {
    ...publicationCanonical(`/charts/${chart}/${date}`),
    title:
      isChartKey(chart) && isChartDate(date)
        ? `${CHARTS[chart].name} · ${formatChartDate(date)} | EnderCharts`
        : "Edition not found | EnderCharts",
  };
}

export default async function DatedChart({ params, searchParams }: Props) {
  const { chart, date } = await params;
  if (!isChartKey(chart) || !isChartDate(date)) notFound();
  return (
    <ChartPage chart={chart} requestedDate={date} query={await searchParams} />
  );
}
