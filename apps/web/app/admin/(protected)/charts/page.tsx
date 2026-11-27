"use client";

import Link from "next/link";
import { AdminTitle, Notice, useAdmin } from "../../_components/ui";

const chartLinks = [
  {
    href: "/admin/charts/ender-hot-100",
    name: "Ender Hot 100",
    type: "Songs",
    description:
      "Review the daily chart for canonical songs ranked by verified streams.",
  },
  {
    href: "/admin/charts/ender-200",
    name: "Ender 200",
    type: "Albums and EPs",
    description:
      "Review the daily chart for releases ranked by attributed streams.",
  },
] as const;

export default function ChartsIndex() {
  const { can } = useAdmin();
  return (
    <>
      <AdminTitle
        title="Chart management"
        description="Choose a chart to review editions, manage publishing, or correct a historical result."
      />
      {can("charts.preview") ? (
        <div className="ops-work-chart-index">
          {chartLinks.map((chart) => (
            <section key={chart.href} className="ops-panel ops-work-chart-tile">
              <p className="ops-work-chart-type">{chart.type}</p>
              <h2>{chart.name}</h2>
              <p className="ops-muted">{chart.description}</p>
              <Link className="ops-button" href={chart.href}>
                Open {chart.name}
              </Link>
            </section>
          ))}
        </div>
      ) : (
        <Notice kind="error">
          You do not have permission to review editions.
        </Notice>
      )}
    </>
  );
}
