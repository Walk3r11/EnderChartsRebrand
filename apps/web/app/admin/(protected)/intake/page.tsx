"use client";

import { useSearchParams } from "next/navigation";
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
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (review) reviewHeading.current?.focus();
  }, [review]);

  function changeRecordingPage(value: number) {
    setOffset(value);
    setRecording("");
    setReview(null);
  }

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
      <AdminTitle
        title="Manual observation"
        description="Record the cumulative stream count for one recording."
      />
      <div className="ops-work-feedback">
        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}
      </div>
      {!can("observations.read") ? (
        <Notice kind="error">
          You do not have permission to inspect observations.
        </Notice>
      ) : (
        <div className="ops-work-split">
          <Panel title="Observation details">
            <form
              className="ops-work-search"
              onSubmit={(event) => {
                event.preventDefault();
                changeRecordingPage(0);
                setQuery(search.trim());
              }}
            >
              <label className="ops-field">
                <span>Search recordings</span>
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  maxLength={100}
                  placeholder="Title or recording ID"
                  disabled={busy}
                />
              </label>
              <button className="ops-button-secondary" disabled={busy}>
                Search
              </button>
            </form>
            <form
              className="ops-form"
              onChange={() => setReview(null)}
              onSubmit={preview}
            >
              <fieldset className="ops-work-group" disabled={busy}>
                <legend>Recording and chart date</legend>
                <div className="ops-work-selection">
                  <label className="ops-field">
                    <span>Chart date</span>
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
                  <label className="ops-field">
                    <span>Recording</span>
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
                </div>
                {options.loading && (
                  <p className="ops-muted" role="status">
                    Loading recordings…
                  </p>
                )}
                {options.error && <Notice kind="error">{options.error}</Notice>}
                {options.data &&
                  !options.loading &&
                  !options.data.recordings.length && (
                    <p className="ops-muted">
                      No recordings match these filters. Try a different chart
                      date or search.
                    </p>
                  )}
                {(offset > 0 || options.data?.nextOffset != null) && (
                  <div className="ops-actions ops-work-pager">
                    {offset > 0 && (
                      <button
                        type="button"
                        className="ops-button-secondary"
                        onClick={() =>
                          changeRecordingPage(Math.max(0, offset - 30))
                        }
                      >
                        Previous
                      </button>
                    )}
                    {options.data?.nextOffset != null && (
                      <button
                        type="button"
                        className="ops-button-secondary"
                        onClick={() =>
                          changeRecordingPage(options.data?.nextOffset ?? 0)
                        }
                      >
                        Next
                      </button>
                    )}
                  </div>
                )}
              </fieldset>
              <fieldset className="ops-work-group" disabled={busy}>
                <legend>Count and evidence</legend>
                <div className="ops-form-row">
                  <div>
                    <label className="ops-field">
                      <span>Cumulative lifetime streams</span>
                      <input
                        name="count"
                        inputMode="numeric"
                        pattern="0|[1-9][0-9]{0,18}"
                        required
                        aria-describedby="exact-count"
                      />
                    </label>
                    <p className="ops-work-hint" id="exact-count">
                      Use digits without separators.
                    </p>
                  </div>
                  <label className="ops-field">
                    <span>Observed time (UTC)</span>
                    <input name="observed" type="datetime-local" required />
                  </label>
                </div>
                <div className="ops-form-row">
                  {options.data?.dataset === "fixture" ? (
                    <label className="ops-field">
                      <span>Counter series</span>
                      <input
                        name="series"
                        defaultValue="fictional-v1"
                        required
                        maxLength={128}
                      />
                    </label>
                  ) : (
                    <label className="ops-field">
                      <span>Approved source</span>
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
                  <label className="ops-field">
                    <span>Private evidence reference</span>
                    <input name="evidence" required maxLength={256} />
                  </label>
                </div>
                <details className="ops-work-disclosure">
                  <summary>Specify a different source time</summary>
                  <label className="ops-field">
                    <span>Source effective time (UTC, if different)</span>
                    <input name="effective" type="datetime-local" />
                  </label>
                </details>
                {can("observations.correct") && (
                  <label className="ops-check">
                    <input name="replace" type="checkbox" /> Replace the
                    selected observation after review
                  </label>
                )}
              </fieldset>
              <div className="ops-work-footer">
                {can("observations.write") ? (
                  <button className="ops-button" disabled={busy || !selected}>
                    Preview observation
                  </button>
                ) : (
                  <p className="ops-muted" role="status">
                    Your access is read only.
                  </p>
                )}
              </div>
            </form>
          </Panel>
          <Panel className="ops-work-side">
            <h2 ref={reviewHeading} tabIndex={-1} id="observation-preview">
              Observation preview
            </h2>
            {!review ? (
              <div className="ops-work-placeholder">
                <strong>Review before saving</strong>
                <p>
                  The preview compares your count with the previous accepted
                  reading. A first valid count establishes a baseline.
                </p>
              </div>
            ) : (
              <>
                <div className="ops-work-summary">
                  <Status tone={review.preview.canConfirm ? "good" : "warning"}>
                    {review.preview.status}
                  </Status>
                  <time dateTime={review.input.chartDate}>
                    {review.input.chartDate}
                  </time>
                </div>
                <dl className="ops-work-values">
                  <div>
                    <dt>Daily gain</dt>
                    <dd>{review.preview.dailyDelta ?? "Unavailable"}</dd>
                  </div>
                  <div>
                    <dt>Submitted cumulative count</dt>
                    <dd>{review.input.count}</dd>
                  </div>
                  <div>
                    <dt>Previous selected cumulative count</dt>
                    <dd>
                      {review.preview.previous
                        ? `${review.preview.previous.count} on ${review.preview.previous.chartDate}`
                        : "No prior count"}
                    </dd>
                  </div>
                </dl>
                {review.preview.warnings.length > 0 && (
                  <div className="ops-work-issues">
                    <h3>Review notes</h3>
                    <ul>
                      {review.preview.warnings.map((item, index) => (
                        <li key={`${item.code}-${index}`}>{item.message}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {review.preview.canConfirm && (
                  <form
                    className="ops-form ops-work-approval"
                    onSubmit={confirm}
                  >
                    <label className="ops-field">
                      <span>Reason for the ledger</span>
                      <input
                        name="reason"
                        required
                        maxLength={2048}
                        disabled={busy}
                      />
                    </label>
                    <button className="ops-button" disabled={busy}>
                      Confirm observation
                    </button>
                  </form>
                )}
              </>
            )}
          </Panel>
        </div>
      )}
    </>
  );
}
