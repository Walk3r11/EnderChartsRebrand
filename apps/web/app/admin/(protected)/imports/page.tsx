"use client";

import { useState, type FormEvent } from "react";
import { api } from "../../_components/client";
import { useAdmin, useResource } from "../../_components/ui";

const root = "/api/v1/admin/intake/imports";
type Batch = {
  id: string;
  status: string;
  summary: Record<string, number>;
  rows: {
    row: number;
    platform: string;
    externalId: string;
    chartDate: string;
    count: string | null;
    status: string;
    warnings: { code: string; message: string }[];
  }[];
};
const counts: [string, string][] = [
  ["total", "Total"],
  ["valid", "Valid"],
  ["invalid", "Invalid"],
  ["duplicates", "Duplicates"],
  ["unknownRecordings", "Unknown recordings"],
  ["invalidPlatforms", "Invalid platforms"],
  ["invalidDates", "Invalid dates"],
  ["invalidCounts", "Invalid counts"],
  ["anomalies", "Anomalies"],
  ["conflicts", "Conflicts"],
];

export default function ImportsPage() {
  const { can } = useAdmin();
  const allowed = can("observations.write");
  const history = useResource<{ items: Batch[] }>(
    can("observations.read") ? root : null,
  );
  const [csv, setCsv] = useState("");
  const [batch, setBatch] = useState<Batch | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  async function dryRun(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    setConfirmed(false);
    setBusy(true);
    try {
      setBatch(
        await api<Batch>(`${root}/dry-run`, { method: "POST", body: { csv } }),
      );
      history.reload();
    } catch (issue) {
      setBatch(null);
      setError(
        issue instanceof Error
          ? issue.message
          : "The CSV could not be reviewed.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!batch || !confirmed) return;
    setBusy(true);
    setError("");
    try {
      await api(`${root}/${batch.id}/commit`, {
        method: "POST",
        body: { confirmed: true },
      });
      setNotice(
        "Import committed. Accepted observations are now in the ledger.",
      );
      setBatch({ ...batch, status: "committed" });
      history.reload();
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : "This batch could not be committed.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header>
        <h1>CSV imports</h1>
        <p>Review cumulative observations before committing a batch.</p>
      </header>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!can("observations.read") ? (
        <p role="alert">You do not have permission to inspect imports.</p>
      ) : (
        <>
          <section className="ops-panel">
            <a href={`${root}/template`} download="stream-observations.csv">
              Download observation template
            </a>
            {allowed && (
              <form className="ops-form" onSubmit={dryRun}>
                <label>
                  CSV file{" "}
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      setBatch(null);
                      if (file.size > 48 * 1024) {
                        setError("Select a CSV of 48 KiB or less.");
                        return;
                      }
                      try {
                        setCsv(await file.text());
                        setError("");
                      } catch {
                        setError("The file could not be read.");
                      }
                    }}
                  />
                </label>
                <label>
                  CSV contents{" "}
                  <textarea
                    rows={7}
                    value={csv}
                    onChange={(event) => {
                      setCsv(event.target.value);
                      setBatch(null);
                    }}
                    required
                    maxLength={48 * 1024}
                  />
                </label>
                <button className="ops-button" disabled={busy}>
                  Run dry-run
                </button>
              </form>
            )}
          </section>
          {batch && (
            <section className="ops-panel">
              <h2>Dry-run report</h2>
              <p role="status">Batch status {batch.status}</p>
              <dl>
                {counts.map(([key, label]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>{batch.summary[key] ?? 0}</dd>
                  </div>
                ))}
              </dl>
              <div className="ops-table-wrap">
                <table className="ops-table">
                  <caption>Validation results by source row</caption>
                  <thead>
                    <tr>
                      <th>Row</th>
                      <th>Platform</th>
                      <th>Recording</th>
                      <th>Date</th>
                      <th>Cumulative count</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {batch.rows.map((row) => (
                      <tr key={row.row}>
                        <td>{row.row}</td>
                        <td>{row.platform}</td>
                        <td>{row.externalId}</td>
                        <td>{row.chartDate}</td>
                        <td>{row.count ?? "—"}</td>
                        <td>
                          {row.status}
                          {row.warnings.length > 0 && (
                            <ul>
                              {row.warnings.map((item, index) => (
                                <li key={`${item.code}-${index}`}>
                                  {item.message}
                                </li>
                              ))}
                            </ul>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {batch.status === "ready" && allowed && (
                <>
                  <label>
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />{" "}
                    Commit the reviewed observations in this batch
                  </label>
                  <button
                    type="button"
                    className="ops-button"
                    disabled={!confirmed || busy}
                    onClick={commit}
                  >
                    Commit import
                  </button>
                </>
              )}
            </section>
          )}
          <section className="ops-panel">
            <h2>Recent imports</h2>
            {history.loading && <p role="status">Loading recent imports…</p>}
            {history.error && <p role="alert">{String(history.error)}</p>}
            {history.data?.items.length ? (
              <ul>
                {history.data.items.map((item) => (
                  <li key={item.id}>
                    {item.status} · {item.summary.total} rows · {item.id}
                  </li>
                ))}
              </ul>
            ) : (
              <p>No imports to display.</p>
            )}
          </section>
        </>
      )}
    </>
  );
}
