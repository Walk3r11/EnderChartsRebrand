"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../../_components/client";
import {
  AdminTitle,
  Notice,
  Panel,
  Status,
  useAdmin,
  useResource,
} from "../../_components/ui";

const root = "/api/v1/admin/intake/imports";
type BatchSummary = {
  id: string;
  status: string;
  summary: Record<string, number>;
  createdAt?: string;
};
type Batch = BatchSummary & {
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

const batchLabel: Record<string, string> = {
  committed: "Committed",
  invalid: "Blocked",
  ready: "Ready to commit",
};

function batchTone(status: string) {
  if (status === "invalid") return "danger";
  return status === "committed" ? "good" : "neutral";
}

export default function ImportsPage() {
  const { can } = useAdmin();
  const allowed = can("observations.write");
  const history = useResource<{ items: BatchSummary[] }>(
    can("observations.read") ? root : null,
  );
  const [csv, setCsv] = useState("");
  const [batch, setBatch] = useState<Batch | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const reportHeading = useRef<HTMLHeadingElement>(null);
  const batchId = batch?.id;
  useEffect(() => {
    if (batchId) reportHeading.current?.focus();
  }, [batchId]);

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

  async function reviewBatch(id: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setConfirmed(false);
    try {
      setBatch(await api<Batch>(`${root}/${id}`));
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : "The batch could not be opened.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function commit() {
    if (!batch || !confirmed || busy) return;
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
      <AdminTitle
        title="CSV imports"
        description="Validate a batch of cumulative stream counts before saving observations."
      />
      <div className="ops-work-feedback">
        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}
      </div>
      {!can("observations.read") ? (
        <Notice kind="error">
          You do not have permission to inspect imports.
        </Notice>
      ) : (
        <>
          <div className="ops-work-split">
            <Panel title="Prepare a batch">
              <div className="ops-actions ops-work-template">
                <a
                  className="ops-button-secondary"
                  href={`${root}/template`}
                  download="stream-observations.csv"
                >
                  Download observation template
                </a>
                <span className="ops-work-hint">CSV files up to 48 KiB</span>
              </div>
              {allowed ? (
                <form className="ops-form" onSubmit={dryRun}>
                  <label className="ops-field ops-work-file">
                    <span>CSV file</span>
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      disabled={busy}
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
                  <label className="ops-field">
                    <span>CSV contents</span>
                    <textarea
                      rows={5}
                      value={csv}
                      onChange={(event) => {
                        setCsv(event.target.value);
                        setBatch(null);
                      }}
                      placeholder="Upload a file or paste CSV here"
                      required
                      disabled={busy}
                      maxLength={48 * 1024}
                    />
                  </label>
                  <div className="ops-work-footer">
                    <button className="ops-button" disabled={busy}>
                      Run dry-run
                    </button>
                  </div>
                </form>
              ) : (
                <p className="ops-muted">Your access is read only.</p>
              )}
            </Panel>
            <Panel title="Recent imports" className="ops-work-side">
              {history.loading && (
                <p className="ops-muted" role="status">
                  Loading recent imports…
                </p>
              )}
              {history.error && <Notice kind="error">{history.error}</Notice>}
              {history.data?.items.length ? (
                <ul className="ops-work-history">
                  {history.data.items.map((item) => (
                    <li key={item.id}>
                      <div>
                        <button
                          type="button"
                          className="ops-work-text-button"
                          onClick={() => void reviewBatch(item.id)}
                          disabled={busy}
                        >
                          Review batch · {item.summary.total}{" "}
                          {item.summary.total === 1 ? "row" : "rows"}
                        </button>
                        {item.createdAt && (
                          <time dateTime={item.createdAt}>
                            {item.createdAt.slice(0, 16).replace("T", " ")} UTC
                          </time>
                        )}
                      </div>
                      <Status tone={batchTone(item.status)}>
                        {batchLabel[item.status] ?? item.status}
                      </Status>
                    </li>
                  ))}
                </ul>
              ) : !history.loading && !history.error ? (
                <div className="ops-work-placeholder">
                  <strong>No imports yet</strong>
                  <p>Validated and committed batches will appear here.</p>
                </div>
              ) : null}
            </Panel>
          </div>
          {batch && (
            <Panel className="ops-work-report">
              <header className="ops-work-summary">
                <h2 ref={reportHeading} tabIndex={-1}>
                  Dry-run report
                </h2>
                <span role="status">
                  <Status tone={batchTone(batch.status)}>
                    {batchLabel[batch.status] ?? batch.status}
                  </Status>
                </span>
              </header>
              <dl className="ops-work-metrics">
                {counts.slice(0, 4).map(([key, label]) => (
                  <div key={key}>
                    <dt>{label}</dt>
                    <dd>{batch.summary[key] ?? 0}</dd>
                  </div>
                ))}
              </dl>
              <details className="ops-work-disclosure">
                <summary>Validation breakdown</summary>
                <dl className="ops-work-metrics">
                  {counts.slice(4).map(([key, label]) => (
                    <div key={key}>
                      <dt>{label}</dt>
                      <dd>{batch.summary[key] ?? 0}</dd>
                    </div>
                  ))}
                </dl>
              </details>
              <div className="ops-table-wrap">
                <table className="ops-table ops-work-row-table">
                  <caption>Validation results by source row</caption>
                  <thead>
                    <tr>
                      <th scope="col">Row</th>
                      <th scope="col">Platform</th>
                      <th scope="col">Recording</th>
                      <th scope="col">Date</th>
                      <th scope="col">Cumulative count</th>
                      <th scope="col">Result</th>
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
                            <ul className="ops-work-small-list">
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
              {batch.status === "invalid" && (
                <Notice kind="warning">
                  Resolve the blocking rows before running another review.
                </Notice>
              )}
              {batch.status === "ready" && allowed && (
                <div className="ops-work-approval ops-actions">
                  <label className="ops-check">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      disabled={busy}
                      onChange={(event) => setConfirmed(event.target.checked)}
                    />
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
                </div>
              )}
            </Panel>
          )}
        </>
      )}
    </>
  );
}
