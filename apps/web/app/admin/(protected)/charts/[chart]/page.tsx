"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "../../../_components/client";
import { useAdmin, useResource } from "../../../_components/ui";

type Revision = {
  id: string;
  revision: number;
  status: string;
  isCurrent: boolean;
};
type Workbench = {
  title: string;
  methodologies: { id: string; version: number; timeZone: string }[];
  dates: string[];
  revisions: Revision[];
};
type Missing = { id: string; reasons: string[] };
type Edition = {
  editionId: string;
  date: string;
  status: string;
  coverage: Record<
    "recordings" | "tracks" | "releases",
    { expected: number; verified: number; missing: Missing[] }
  > & {
    blockingAnomalies: Missing[];
    significance: {
      subjectId: string;
      reasons: string[];
      previousRank: number | null;
      verifiedDays: number;
    }[];
  };
  items: {
    rank: number;
    subjectId: string;
    title?: string;
    streams: {
      spotify: string | null;
      soundcloud: string | null;
      combined: string | null;
    };
    previousRank: number | null;
  }[];
};
type Correction = {
  previewDigest: string | null;
  blockedDate: string | null;
  changes: { prior: Edition; candidate: Edition; blocked: boolean }[];
};

function Candidate({ edition }: { edition: Edition }) {
  return (
    <>
      <p>
        <strong>{edition.status}</strong> · {edition.date}
      </p>
      <p className="ops-muted">
        Revision <code>{edition.editionId}</code>
      </p>
      <ul aria-label="Coverage">
        {(["recordings", "tracks", "releases"] as const).map((key) => (
          <li key={key}>
            {key}: {edition.coverage[key].verified} of{" "}
            {edition.coverage[key].expected} verified
          </li>
        ))}
      </ul>
      {edition.coverage.blockingAnomalies.length > 0 && (
        <details open>
          <summary>Blocking anomalies</summary>
          <ul>
            {edition.coverage.blockingAnomalies.map(
              ({ id, reasons }, index) => (
                <li key={`${id}-${index}`}>
                  <code>{id}</code> · {reasons.join(", ")}
                </li>
              ),
            )}
          </ul>
        </details>
      )}
      {(["recordings", "tracks", "releases"] as const).map(
        (key) =>
          edition.coverage[key].missing.length > 0 && (
            <details key={key}>
              <summary>Missing {key}</summary>
              <ul>
                {edition.coverage[key].missing.map(({ id, reasons }) => (
                  <li key={id}>
                    <code>{id}</code> · {reasons.join(", ")}
                  </li>
                ))}
              </ul>
            </details>
          ),
      )}
      {edition.coverage.significance.length > 0 && (
        <details>
          <summary>Missing-subject impact</summary>
          <ul>
            {edition.coverage.significance.map((item) => (
              <li key={item.subjectId}>
                <code>{item.subjectId}</code> · {item.reasons.join(", ")} ·
                prior rank {item.previousRank ?? "unavailable"} ·{" "}
                {item.verifiedDays} verified days
              </li>
            ))}
          </ul>
        </details>
      )}
      {edition.items.length ? (
        <div className="ops-table-wrap">
          <table className="ops-table">
            <caption>Candidate daily gains</caption>
            <thead>
              <tr>
                <th>Rank</th>
                <th>Subject</th>
                <th>Previous rank</th>
                <th>Spotify</th>
                <th>SoundCloud</th>
                <th>Combined</th>
              </tr>
            </thead>
            <tbody>
              {edition.items.map((entry) => (
                <tr key={entry.subjectId}>
                  <td>{entry.rank}</td>
                  <th scope="row">{entry.title ?? entry.subjectId}</th>
                  <td>{entry.previousRank ?? "—"}</td>
                  <td>{entry.streams.spotify ?? "—"}</td>
                  <td>{entry.streams.soundcloud ?? "—"}</td>
                  <td>{entry.streams.combined ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p>This edition has no ranked entries.</p>
      )}
    </>
  );
}

export default function ChartManagement() {
  const { chart } = useParams<{ chart: string }>();
  const { can } = useAdmin();
  const dateHint = useSearchParams().get("date");
  const [date, setDate] = useState(
    dateHint && /^\d{4}-\d{2}-\d{2}$/.test(dateHint) ? dateHint : "",
  );
  const [edition, setEdition] = useState<Edition | null>(null);
  const [correction, setCorrection] = useState<Correction | null>(null);
  const [requestKey, setRequestKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const validChart = chart === "ender-hot-100" || chart === "ender-200";
  const base = `/api/v1/admin/charts/${chart}`;
  const info = useResource<Workbench>(
    validChart && can("charts.preview")
      ? `${base}/workbench${date ? `?date=${date}` : ""}`
      : null,
  );
  const current = info.data?.revisions.find((item) => item.isCurrent);

  async function action(task: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await task();
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : "The operation could not be completed.",
      );
    } finally {
      setBusy(false);
    }
  }

  function chooseDate(value: string) {
    setDate(value);
    setEdition(null);
    setCorrection(null);
    setNotice("");
    setError("");
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await action(async () => {
      setCorrection(null);
      setEdition(
        await api<Edition>(`${base}/generate`, {
          method: "POST",
          body: { date },
        }),
      );
      setRequestKey(crypto.randomUUID());
      info.reload();
    });
  }

  async function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await action(async () => {
      await api(`${base}/periods`, {
        method: "POST",
        body: { date, methodologyId: form.get("methodology") },
      });
      setNotice("Tracking day is available.");
      info.reload();
    });
  }

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!edition) return;
    const form = new FormData(event.currentTarget);
    if (!form.has("confirm")) return;
    await action(async () => {
      await api(`${base}/publish`, {
        method: "POST",
        body: {
          date: edition.date,
          editionId: edition.editionId,
          requestKey,
          reason: form.get("reason"),
        },
      });
      setNotice("The reviewed edition is published.");
      setEdition(null);
      info.reload();
    });
  }

  async function reviewCorrection() {
    if (!current) return;
    await action(async () => {
      setCorrection(
        await api<Correction>(`${base}/correction-preview`, {
          method: "POST",
          body: { fromDate: date, expectedEditionId: current.id },
        }),
      );
      setRequestKey(crypto.randomUUID());
      info.reload();
    });
  }

  async function publishCorrection(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current || !correction?.previewDigest) return;
    const form = new FormData(event.currentTarget);
    if (!form.has("confirm")) return;
    await action(async () => {
      await api(`${base}/reviewed-correction`, {
        method: "POST",
        body: {
          fromDate: date,
          expectedEditionId: current.id,
          expectedPreviewDigest: correction.previewDigest,
          requestKey,
          reason: form.get("reason"),
        },
      });
      setNotice("The reviewed chart revisions are published.");
      setCorrection(null);
      setEdition(null);
      info.reload();
    });
  }

  return (
    <>
      <header>
        <Link href="/admin/charts">All charts</Link>
        <h1>
          {info.data?.title ??
            (chart === "ender-hot-100" ? "Ender Hot 100" : "Ender 200")}
        </h1>
      </header>
      {!validChart || !can("charts.preview") ? (
        <p role="alert">
          Chart management is unavailable for this account or chart.
        </p>
      ) : (
        <>
          {info.loading && <p role="status">Loading chart operations…</p>}
          {info.error && <p role="alert">{String(info.error)}</p>}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          <section className="ops-panel">
            <form className="ops-actions" onSubmit={generate}>
              <label>
                Chart date{" "}
                <input
                  value={date}
                  onChange={(event) => chooseDate(event.target.value)}
                  required
                  type="date"
                  list="registered-chart-days"
                />
              </label>
              <datalist id="registered-chart-days">
                {info.data?.dates.map((item) => (
                  <option key={item} value={item} />
                ))}
              </datalist>
              {can("charts.generate") && (
                <button className="ops-button" disabled={busy || !date}>
                  Generate candidate
                </button>
              )}
            </form>
            {!!date &&
            can("charts.generate") &&
            info.data?.methodologies.length ? (
              <details>
                <summary>Register a tracking day</summary>
                <form className="ops-form" onSubmit={register}>
                  <label>
                    Approved methodology{" "}
                    <select name="methodology">
                      {info.data.methodologies.map((item) => (
                        <option key={item.id} value={item.id}>
                          Version {item.version} · {item.timeZone}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button className="ops-button-secondary" disabled={busy}>
                    Register tracking day
                  </button>
                </form>
              </details>
            ) : null}
          </section>
          <section className="ops-panel">
            <h2>Revision history</h2>
            {info.data?.revisions.length ? (
              <ul>
                {info.data.revisions.map((item) => (
                  <li key={item.id}>
                    <button
                      type="button"
                      className="ops-button-secondary"
                      disabled={busy}
                      onClick={() =>
                        void action(async () => {
                          setEdition(
                            await api<Edition>(`${base}/preview/${item.id}`),
                          );
                          setRequestKey(crypto.randomUUID());
                        })
                      }
                    >
                      Revision {item.revision} · {item.status}
                      {item.isCurrent ? " · current" : ""}
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Choose a date with editions to inspect revision history.</p>
            )}
            {current && can("charts.correct") && (
              <button
                className="ops-button-secondary"
                disabled={busy}
                onClick={() => void reviewCorrection()}
              >
                Preview historical correction
              </button>
            )}
          </section>
          {edition && (
            <section className="ops-panel">
              <h2>Edition review</h2>
              <Candidate edition={edition} />
              {edition.status === "draft" &&
                !current &&
                can("charts.publish") && (
                  <form className="ops-form" onSubmit={publish}>
                    <label>
                      Publication reason{" "}
                      <input name="reason" required maxLength={2048} />
                    </label>
                    <label>
                      <input type="checkbox" name="confirm" required /> I
                      reviewed this specific candidate for publication
                    </label>
                    <button className="ops-button" disabled={busy}>
                      Publish reviewed edition
                    </button>
                  </form>
                )}
            </section>
          )}
          {correction && (
            <section className="ops-panel">
              <h2>Correction review</h2>
              {correction.blockedDate && (
                <p role="alert">
                  Coverage or source rights block correction on{" "}
                  {correction.blockedDate}.
                </p>
              )}
              {!correction.changes.length && (
                <p>There are no changed editions.</p>
              )}
              {correction.changes.map(({ prior, candidate }) => (
                <details key={candidate.editionId}>
                  <summary>
                    {candidate.date} · replacement for {prior.editionId}
                  </summary>
                  <Candidate edition={candidate} />
                </details>
              ))}
              {correction.previewDigest &&
                correction.changes.length > 0 &&
                can("charts.correct") && (
                  <form className="ops-form" onSubmit={publishCorrection}>
                    <label>
                      Correction reason{" "}
                      <input name="reason" required maxLength={2048} />
                    </label>
                    <label>
                      <input type="checkbox" name="confirm" required /> Publish
                      these exact reviewed corrections
                    </label>
                    <button className="ops-button" disabled={busy}>
                      Publish correction
                    </button>
                  </form>
                )}
            </section>
          )}
        </>
      )}
    </>
  );
}
