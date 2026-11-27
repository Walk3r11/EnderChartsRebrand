"use client";

import Link from "next/link";
import { useState } from "react";
import { useAdmin, useResource } from "../../_components/ui";

type Entry = {
  editionId: string;
  date: string;
  status: string;
  anomalies: { id: string; reasons: string[] }[] | null;
};
type Snapshot = { items: Entry[]; nextBefore: string | null };
const roots = { "ender-hot-100": "Ender Hot 100", "ender-200": "Ender 200" };

export default function AnomaliesPage() {
  const { can } = useAdmin();
  const [chart, setChart] = useState<keyof typeof roots>("ender-hot-100");
  const [before, setBefore] = useState<string | null>(null);
  const queue = useResource<Snapshot>(
    can("anomalies.read")
      ? `/api/v1/admin/charts/${chart}/anomalies${before ? `?before=${before}` : ""}`
      : null,
  );
  const items = queue.data?.items.filter(({ anomalies }) => anomalies?.length);
  return (
    <>
      <header>
        <h1>Anomaly review</h1>
        <p>
          Review affected dates from the latest candidate for each chart day.
        </p>
      </header>
      {!can("anomalies.read") ? (
        <p role="alert">You do not have permission to inspect anomalies.</p>
      ) : (
        <section className="ops-panel">
          <label>
            Chart{" "}
            <select
              value={chart}
              onChange={(event) => {
                setChart(event.target.value as keyof typeof roots);
                setBefore(null);
              }}
            >
              {Object.entries(roots).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {queue.loading && <p role="status">Loading anomaly queue…</p>}
          {queue.error && <p role="alert">{String(queue.error)}</p>}
          {!queue.loading && !items?.length && (
            <p>No blocking anomalies on this page.</p>
          )}
          {items?.map((item) => (
            <section key={item.editionId}>
              <h2>{item.date}</h2>
              <ul>
                {item.anomalies?.map(({ id, reasons }, index) => (
                  <li key={`${id}-${index}`}>
                    <code>{id}</code> · {reasons.join(", ")}
                  </li>
                ))}
              </ul>
              <div className="ops-actions">
                <Link href={`/admin/intake?chartDate=${item.date}`}>
                  Review evidence for {item.date}
                </Link>
                {can("charts.preview") && (
                  <Link href={`/admin/charts/${chart}?date=${item.date}`}>
                    Review chart for {item.date}
                  </Link>
                )}
              </div>
            </section>
          ))}
          <div className="ops-actions">
            {before && (
              <button
                className="ops-button-secondary"
                type="button"
                onClick={() => setBefore(null)}
              >
                Newest
              </button>
            )}
            {queue.data?.nextBefore && (
              <button
                className="ops-button-secondary"
                type="button"
                onClick={() => setBefore(queue.data?.nextBefore ?? null)}
              >
                Older dates
              </button>
            )}
          </div>
        </section>
      )}
    </>
  );
}
