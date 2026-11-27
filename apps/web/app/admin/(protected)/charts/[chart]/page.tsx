"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../../../_components/client";
import {
  AdminTitle,
  Notice,
  Panel,
  Status,
  useAdmin,
  useResource,
} from "../../../_components/ui";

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

const coverageTypes = [
  { key: "recordings", label: "Recordings" },
  { key: "tracks", label: "Songs" },
  { key: "releases", label: "Releases" },
] as const;

function Candidate({ edition }: { edition: Edition }) {
  return (
    <>
      <div className="ops-work-summary">
        <Status
          tone={
            edition.status === "draft"
              ? "neutral"
              : edition.status === "incomplete"
                ? "warning"
                : "good"
          }
        >
          {edition.status}
        </Status>
        <time dateTime={edition.date}>{edition.date}</time>
      </div>
      <dl className="ops-work-metrics" aria-label="Coverage">
        {coverageTypes.map(({ key, label }) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd>
              {edition.coverage[key].verified}
              <span> / {edition.coverage[key].expected}</span>
            </dd>
          </div>
        ))}
      </dl>
      <details className="ops-work-disclosure">
        <summary>Edition identifier</summary>
        <p>
          <code>{edition.editionId}</code>
        </p>
      </details>
      {edition.coverage.blockingAnomalies.length > 0 && (
        <details className="ops-work-disclosure ops-work-blocking" open>
          <summary>
            {edition.coverage.blockingAnomalies.length} blocking anomalies
          </summary>
          <ul className="ops-work-small-list">
            {edition.coverage.blockingAnomalies.map(
              ({ id, reasons }, index) => (
                <li key={`${id}-${index}`}>
                  {reasons.join(", ")} <code>{id}</code>
                </li>
              ),
            )}
          </ul>
        </details>
      )}
      {coverageTypes.map(
        ({ key, label }) =>
          edition.coverage[key].missing.length > 0 && (
            <details className="ops-work-disclosure" key={key}>
              <summary>
                Missing {label.toLowerCase()} (
                {edition.coverage[key].missing.length})
              </summary>
              <ul className="ops-work-small-list">
                {edition.coverage[key].missing.map(({ id, reasons }) => (
                  <li key={id}>
                    {reasons.join(", ")} <code>{id}</code>
                  </li>
                ))}
              </ul>
            </details>
          ),
      )}
      {edition.coverage.significance.length > 0 && (
        <details className="ops-work-disclosure">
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
          <table className="ops-table ops-work-rank-table">
            <caption>Candidate daily gains</caption>
            <thead>
              <tr>
                <th scope="col">Rank</th>
                <th scope="col">Subject</th>
                <th scope="col">Previous rank</th>
                <th scope="col">Spotify</th>
                <th scope="col">SoundCloud</th>
                <th scope="col">Combined</th>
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
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (edition || correction) reviewHeading.current?.focus();
  }, [edition, correction]);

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
    setRequestKey("");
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
      setEdition(null);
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
      <AdminTitle
        title={
          info.data?.title ??
          (validChart
            ? chart === "ender-hot-100"
              ? "Ender Hot 100"
              : "Ender 200"
            : "Chart management")
        }
        description="Choose a chart date to review a candidate or revise a published edition."
        action={
          <Link className="ops-button-secondary" href="/admin/charts">
            All charts
          </Link>
        }
      />
      {!validChart || !can("charts.preview") ? (
        <Notice kind="error">
          Chart management is unavailable for this account or chart.
        </Notice>
      ) : (
        <>
          <div className="ops-work-feedback">
            {info.error && <Notice kind="error">{info.error}</Notice>}
            {error && <Notice kind="error">{error}</Notice>}
            {notice && <Notice kind="success">{notice}</Notice>}
          </div>
          <Panel className="ops-work-date">
            <form className="ops-work-date-form" onSubmit={generate}>
              <label className="ops-field">
                <span>Chart date</span>
                <input
                  value={date}
                  onChange={(event) => chooseDate(event.target.value)}
                  required
                  type="date"
                  list="registered-chart-days"
                  disabled={busy}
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
              <details className="ops-work-disclosure">
                <summary>Register a tracking day</summary>
                <form className="ops-form" onSubmit={register}>
                  <label className="ops-field">
                    <span>Approved methodology</span>
                    <select name="methodology" disabled={busy}>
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
          </Panel>
          <div className="ops-work-split ops-work-chart-desk">
            <Panel className="ops-work-report">
              <h2 ref={reviewHeading} tabIndex={-1}>
                {correction ? "Correction review" : "Edition review"}
              </h2>
              {edition && (
                <>
                  <Candidate edition={edition} />
                  {edition.status === "draft" &&
                    !current &&
                    can("charts.publish") && (
                      <form
                        className="ops-form ops-work-approval"
                        onSubmit={publish}
                      >
                        <h3>Publish this edition</h3>
                        <label className="ops-field">
                          <span>Publication reason</span>
                          <input
                            name="reason"
                            required
                            maxLength={2048}
                            disabled={busy}
                          />
                        </label>
                        <label className="ops-check">
                          <input
                            type="checkbox"
                            name="confirm"
                            required
                            disabled={busy}
                          />{" "}
                          I reviewed this specific candidate for publication
                        </label>
                        <button className="ops-button" disabled={busy}>
                          Publish reviewed edition
                        </button>
                      </form>
                    )}
                </>
              )}
              {correction && (
                <>
                  {correction.blockedDate && (
                    <Notice kind="error">
                      Coverage or source rights block correction on{" "}
                      {correction.blockedDate}.
                    </Notice>
                  )}
                  {!correction.changes.length && !correction.blockedDate && (
                    <p className="ops-muted">There are no changed editions.</p>
                  )}
                  <div className="ops-work-corrections">
                    {correction.changes.map(
                      ({ prior, candidate, blocked }, index) => (
                        <details
                          key={candidate.editionId}
                          open={index === 0}
                          className="ops-work-disclosure"
                        >
                          <summary>
                            <time dateTime={candidate.date}>
                              {candidate.date}
                            </time>{" "}
                            · {blocked ? "Blocked" : "Replacement edition"}
                          </summary>
                          <p className="ops-work-hint">
                            Replaces <code>{prior.editionId}</code>
                          </p>
                          <Candidate edition={candidate} />
                        </details>
                      ),
                    )}
                  </div>
                  {correction.previewDigest &&
                    correction.changes.length > 0 &&
                    can("charts.correct") && (
                      <form
                        className="ops-form ops-work-approval"
                        onSubmit={publishCorrection}
                      >
                        <h3>Publish these corrections</h3>
                        <label className="ops-field">
                          <span>Correction reason</span>
                          <input
                            name="reason"
                            required
                            maxLength={2048}
                            disabled={busy}
                          />
                        </label>
                        <label className="ops-check">
                          <input
                            type="checkbox"
                            name="confirm"
                            required
                            disabled={busy}
                          />{" "}
                          Publish these exact reviewed corrections
                        </label>
                        <button className="ops-button" disabled={busy}>
                          Publish correction
                        </button>
                      </form>
                    )}
                </>
              )}
              {!edition && !correction && (
                <div className="ops-work-placeholder">
                  <strong>
                    {date ? "No edition selected" : "Choose a chart date"}
                  </strong>
                  <p>
                    {date
                      ? "Generate a candidate or select an existing revision to see coverage and rankings."
                      : "A chart date lets you generate a candidate or inspect its revisions."}
                  </p>
                </div>
              )}
            </Panel>
            <Panel title="Revision history" className="ops-work-side">
              {info.loading && (
                <p className="ops-muted" role="status">
                  Loading chart operations…
                </p>
              )}
              {info.data?.revisions.length ? (
                <ul className="ops-work-history ops-work-revisions">
                  {info.data.revisions.map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        aria-pressed={edition?.editionId === item.id}
                        disabled={busy}
                        onClick={() =>
                          void action(async () => {
                            const selected = await api<Edition>(
                              `${base}/preview/${item.id}`,
                            );
                            setEdition(selected);
                            setCorrection(null);
                            setRequestKey(crypto.randomUUID());
                          })
                        }
                      >
                        <span>Revision {item.revision}</span>
                        <Status tone={item.isCurrent ? "good" : "neutral"}>
                          {item.isCurrent ? "Current" : item.status}
                        </Status>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : !info.loading && !info.error ? (
                <p className="ops-muted">
                  {date
                    ? "This date has no saved editions."
                    : "Revisions will appear after you choose a date."}
                </p>
              ) : null}
              {current && can("charts.correct") && (
                <div className="ops-work-footer">
                  <button
                    className="ops-button-secondary"
                    disabled={busy}
                    onClick={() => void reviewCorrection()}
                  >
                    Preview historical correction
                  </button>
                </div>
              )}
            </Panel>
          </div>
        </>
      )}
    </>
  );
}
