"use client";

import Link from "next/link";
import { useState } from "react";
import {
  AdminTitle,
  Notice,
  Panel,
  Status,
  useAdmin,
  useResource,
} from "../../_components/ui";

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
      <AdminTitle
        title="Anomaly review"
        description="Find validation issues that block a chart edition."
      />
      {!can("anomalies.read") ? (
        <Notice kind="error">
          You do not have permission to inspect anomalies.
        </Notice>
      ) : (
        <Panel className="ops-work-report">
          <div className="ops-work-queue-toolbar">
            <label className="ops-field">
              <span>Chart</span>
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
            {before && (
              <p className="ops-work-hint">
                Chart dates before <time dateTime={before}>{before}</time>
              </p>
            )}
          </div>
          {queue.loading && (
            <p className="ops-muted" role="status">
              Loading anomaly queue…
            </p>
          )}
          {queue.error && <Notice kind="error">{queue.error}</Notice>}
          {!queue.loading && !queue.error && !items?.length && (
            <div className="ops-work-placeholder">
              <strong>No blocking anomalies on this page</strong>
              <p>
                Check another chart or browse older chart dates when available.
              </p>
            </div>
          )}
          {items?.length ? (
            <ol
              className="ops-work-queue"
              aria-label="Chart dates with blocking anomalies"
            >
              {items.map((item) => (
                <li key={item.editionId}>
                  <details className="ops-work-disclosure">
                    <summary className="ops-work-queue-date">
                      <time dateTime={item.date}>{item.date}</time>
                      <Status tone="warning">
                        {item.anomalies?.length}{" "}
                        {(item.anomalies?.length ?? 0) === 1
                          ? "blocker"
                          : "blockers"}
                      </Status>
                    </summary>
                    <ul className="ops-work-small-list">
                      {item.anomalies?.map(({ id, reasons }, index) => (
                        <li key={`${id}-${index}`}>
                          <strong>
                            {reasons
                              .map((reason) => reason.replace(/[_-]/g, " "))
                              .join(", ")}
                          </strong>
                          <code>{id}</code>
                        </li>
                      ))}
                    </ul>
                    <div className="ops-actions ops-work-footer">
                      {can("observations.read") && (
                        <Link
                          className="ops-button-secondary"
                          href={`/admin/intake?chartDate=${item.date}`}
                        >
                          Review evidence for {item.date}
                        </Link>
                      )}
                      {can("charts.preview") && (
                        <Link
                          className="ops-button-secondary"
                          href={`/admin/charts/${chart}?date=${item.date}`}
                        >
                          Review chart for {item.date}
                        </Link>
                      )}
                    </div>
                  </details>
                </li>
              ))}
            </ol>
          ) : null}
          {(before || queue.data?.nextBefore) && (
            <div className="ops-actions ops-work-footer">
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
          )}
        </Panel>
      )}
    </>
  );
}
