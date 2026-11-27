"use client";

import { useSearchParams } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "../../_components/client";
import { useAdmin, useResource } from "../../_components/ui";

type Recording = {
  id: string;
  platform: string;
  externalId: string;
  title: string;
  authorizations: { id: string; seriesKey: string }[];
};
type Options = {
  dataset: string;
  dates: string[];
  recordings: Recording[];
  nextOffset: number | null;
};
type Preview = {
  status: string;
  previous: { chartDate: string; count: string } | null;
  dailyDelta: string | null;
  warnings: { code: string; message: string }[];
  canConfirm: boolean;
  previewKey: string;
};
type Evidence = {
  recordingId: string;
  chartDate: string;
  observedAt: string;
  effectiveAt?: string;
  count: string;
  seriesKey: string;
  authorizationId?: string;
  evidenceRef: string;
  replace: boolean;
};

const root = "/api/v1/admin/intake";
const utc = (value: string) => `${value}${value.length === 16 ? ":00" : ""}Z`;

export default function IntakePage() {
  const { can } = useAdmin();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const params = useSearchParams();
  const dateHint = params.get("chartDate");
  const [day, setDay] = useState(
    dateHint && /^\d{4}-\d{2}-\d{2}$/.test(dateHint) ? dateHint : "",
  );
  const [recording, setRecording] = useState<string>("");
  const [review, setReview] = useState<{
    input: Evidence;
    preview: Preview;
  } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const options = useResource<Options>(
    can("observations.read")
      ? `${root}/options?${new URLSearchParams({ ...(query ? { q: query } : {}), ...(day ? { chartDate: day } : {}), offset: String(offset), limit: "30" })}`
      : null,
  );
  const selected = options.data?.recordings.find(({ id }) => id === recording);

  async function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || busy) return;
    setBusy(true);
    setNotice("");
    setError("");
    const form = new FormData(event.currentTarget);
    const get = (name: string) => String(form.get(name) ?? "");
    const approval = selected.authorizations.find(
      ({ id }) => id === get("authorization"),
    );
    const input: Evidence = {
      recordingId: selected.id,
      chartDate: get("date"),
      observedAt: utc(get("observed")),
      ...(get("effective") ? { effectiveAt: utc(get("effective")) } : {}),
      count: get("count"),
      seriesKey: approval?.seriesKey ?? get("series"),
      ...(approval ? { authorizationId: approval.id } : {}),
      evidenceRef: get("evidence"),
      replace: form.has("replace"),
    };
    try {
      setReview({
        input,
        preview: await api<Preview>(`${root}/preview`, {
          method: "POST",
          body: input,
        }),
      });
    } catch (issue) {
      setReview(null);
      setError(
        issue instanceof Error
          ? issue.message
          : "Could not preview the observation.",
      );
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!review || busy) return;
    setBusy(true);
    setError("");
    const reason = String(
      new FormData(event.currentTarget).get("reason") ?? "",
    );
    try {
      await api(`${root}/confirm`, {
        method: "POST",
        body: {
          ...review.input,
          previewKey: review.preview.previewKey,
          reason,
        },
      });
      setNotice("Observation recorded in the ledger.");
      setReview(null);
      options.reload();
    } catch (issue) {
      setError(
        issue instanceof Error
          ? issue.message
          : "Could not record the observation.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header>
        <h1>Manual observation</h1>
        <p>
          Enter an exact cumulative count and review its daily gain before
          recording evidence.
        </p>
      </header>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!can("observations.read") ? (
        <p role="alert">You do not have permission to inspect observations.</p>
      ) : (
        <>
          {options.loading && <p role="status">Loading recordings…</p>}
          {options.error && <p role="alert">{String(options.error)}</p>}
          <section className="ops-panel">
            <form
              className="ops-actions"
              onSubmit={(event) => {
                event.preventDefault();
                setOffset(0);
                setQuery(search.trim());
                setRecording("");
                setReview(null);
              }}
            >
              <label>
                Search recordings{" "}
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  maxLength={100}
                />
              </label>
              <button className="ops-button-secondary">Search</button>
              {offset > 0 && (
                <button
                  type="button"
                  className="ops-button-secondary"
                  onClick={() => {
                    setOffset(Math.max(0, offset - 30));
                    setRecording("");
                  }}
                >
                  Previous
                </button>
              )}
              {options.data?.nextOffset != null && (
                <button
                  type="button"
                  className="ops-button-secondary"
                  onClick={() => {
                    setOffset(options.data?.nextOffset ?? 0);
                    setRecording("");
                  }}
                >
                  Next
                </button>
              )}
            </form>
            <form
              className="ops-form"
              onChange={() => setReview(null)}
              onSubmit={preview}
            >
              <label>
                Chart date{" "}
                <input
                  name="date"
                  type="date"
                  required
                  value={day}
                  onChange={(event) => {
                    setDay(event.target.value);
                    setOffset(0);
                  }}
                  list="known-observation-days"
                />
              </label>
              <datalist id="known-observation-days">
                {options.data?.dates.map((date) => (
                  <option key={date} value={date} />
                ))}
              </datalist>
              <label>
                Recording{" "}
                <select
                  required
                  value={recording}
                  onChange={(event) => setRecording(event.target.value)}
                >
                  <option value="">Choose a recording</option>
                  {options.data?.recordings.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.title} · {item.platform} · {item.externalId}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Cumulative lifetime streams{" "}
                <input
                  name="count"
                  inputMode="numeric"
                  pattern="0|[1-9][0-9]{0,18}"
                  required
                  aria-describedby="exact-count"
                />
              </label>
              <p id="exact-count">
                Use digits without separators. A first valid count establishes a
                baseline.
              </p>
              <label>
                Observed time (UTC){" "}
                <input name="observed" type="datetime-local" required />
              </label>
              <label>
                Source effective time (UTC, if different){" "}
                <input name="effective" type="datetime-local" />
              </label>
              {options.data?.dataset === "fixture" ? (
                <label>
                  Counter series{" "}
                  <input
                    name="series"
                    defaultValue="fictional-v1"
                    required
                    maxLength={128}
                  />
                </label>
              ) : (
                <label>
                  Approved source{" "}
                  <select name="authorization" required>
                    <option value="">Choose approved rights</option>
                    {selected?.authorizations.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.seriesKey}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <label>
                Private evidence reference{" "}
                <input name="evidence" required maxLength={256} />
              </label>
              {can("observations.correct") && (
                <label>
                  <input name="replace" type="checkbox" /> Replace the selected
                  observation after review
                </label>
              )}
              {can("observations.write") ? (
                <button className="ops-button" disabled={busy || !selected}>
                  Preview observation
                </button>
              ) : (
                <p role="status">Your access is read only.</p>
              )}
            </form>
          </section>
          {review && (
            <section className="ops-panel">
              <h2>Observation preview</h2>
              <dl>
                <dt>Status</dt>
                <dd>{review.preview.status}</dd>
                <dt>Previous selected cumulative count</dt>
                <dd>
                  {review.preview.previous
                    ? `${review.preview.previous.count} on ${review.preview.previous.chartDate}`
                    : "No prior count"}
                </dd>
                <dt>Daily gain</dt>
                <dd>{review.preview.dailyDelta ?? "Unavailable"}</dd>
              </dl>
              {review.preview.warnings.length > 0 && (
                <ul>
                  {review.preview.warnings.map((item, index) => (
                    <li key={`${item.code}-${index}`}>{item.message}</li>
                  ))}
                </ul>
              )}
              {review.preview.canConfirm && (
                <form className="ops-form" onSubmit={confirm}>
                  <label>
                    Reason for the ledger{" "}
                    <input name="reason" required maxLength={2048} />
                  </label>
                  <button className="ops-button" disabled={busy}>
                    Confirm observation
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
