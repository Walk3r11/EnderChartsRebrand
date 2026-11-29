"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api, errorMessage } from "../../_components/client";
import { Notice, Status, useResource } from "../../_components/ui";
import { collectionApi } from "./model";

const endpoint = `${collectionApi}/enrollments`;
const platforms = [
  {
    key: "SPOTIFY",
    label: "Spotify",
    placeholder: "https://open.spotify.com/artist/…",
  },
  {
    key: "SOUNDCLOUD",
    label: "SoundCloud",
    placeholder: "https://soundcloud.com/…",
  },
] as const;
type Platform = (typeof platforms)[number]["key"];
type Enrollment = {
  id: string;
  platform: Platform;
  canonicalUrl: string;
  status: "scheduled" | "active" | "blocked" | "review";
  nextDiscoveryAt: string | null;
  lastDiscoveredAt: string | null;
  issue: string | null;
  artistId: string | null;
};

const statusLabels = {
  scheduled: "Scheduled",
  active: "Monitoring",
  blocked: "Source pending",
  review: "Needs review",
};
const issues: Record<string, string> = {
  identity_conflict: "Review the recording or release mapping.",
  release_attribution_conflict: "Review this release’s primary attribution.",
  invalid_catalogue: "Review the catalogue data supplied by the source.",
  discovery_unavailable: "Discovery could not finish. The worker will retry.",
  fixture_artist_required: "Use one of the fictional profiles in this preview.",
  fixture_source_unavailable: "This profile has no fictional source.",
  live_source_disabled: "This artist is saved and awaiting source approval.",
};
const times = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "UTC",
});
function formatTime(value: string | null) {
  return value ? `${times.format(new Date(value))} UTC` : "—";
}

export function ArtistEnrollments({
  writable,
  refresh,
}: {
  writable: boolean;
  refresh: number;
}) {
  const [offset, setOffset] = useState(0);
  const { data, loading, error, reload } = useResource<{
    items: Enrollment[];
    nextOffset: number | null;
  }>(`${endpoint}?offset=${offset}`);
  const [urls, setUrls] = useState({ SPOTIFY: "", SOUNDCLOUD: "" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [submissionError, setSubmissionError] = useState("");
  const pending = data?.items.some(({ status }) => status === "scheduled");

  useEffect(() => {
    if (refresh) reload();
  }, [refresh, reload]);
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(reload, 4000);
    return () => clearInterval(timer);
  }, [pending, reload]);

  async function enroll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !writable) return;
    const selected = platforms.filter(({ key }) => urls[key].trim());
    if (!selected.length) return;
    setBusy(true);
    setSubmissionError("");
    setNotice("");
    const errors = [];
    let saved = 0;
    for (const { key, label } of selected) {
      try {
        await api<Enrollment>(endpoint, {
          method: "POST",
          body: { url: urls[key].trim() },
        });
        setUrls((previous) => ({ ...previous, [key]: "" }));
        saved++;
      } catch (problem) {
        errors.push(`${label}. ${errorMessage(problem)}`);
      }
    }
    if (saved) {
      setNotice(saved === 1 ? "Artist link saved." : "Artist links saved.");
      setOffset(0);
      reload();
    }
    setSubmissionError(errors.join(" "));
    setBusy(false);
  }

  return (
    <section id="collection-enrollments" className="ops-panel">
      <div className="ops-panel-heading">
        <h2>Artist enrollment</h2>
        <p>
          Register an artist profile once. The worker checks for new releases
          when the source is eligible.
        </p>
      </div>
      {writable && (
        <form className="ops-form" onSubmit={enroll}>
          <div className="collection-enrollment-fields">
            {platforms.map(({ key, label, placeholder }) => (
              <label key={key}>
                {label} artist URL
                <input
                  type="url"
                  maxLength={512}
                  placeholder={placeholder}
                  value={urls[key]}
                  disabled={busy}
                  onChange={(event) => {
                    const value = event.target.value;
                    setUrls((previous) => ({ ...previous, [key]: value }));
                  }}
                />
              </label>
            ))}
          </div>
          <div className="ops-actions">
            <button
              className="ops-button"
              disabled={
                busy || !(urls.SPOTIFY.trim() || urls.SOUNDCLOUD.trim())
              }
            >
              {busy ? "Saving…" : "Enroll artist"}
            </button>
          </div>
        </form>
      )}
      {submissionError && <Notice kind="error">{submissionError}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}
      {error && <Notice kind="error">{error}</Notice>}
      {loading && !data && <Notice>Loading enrolled artists…</Notice>}
      {data?.items.length === 0 && <Notice>No artist links enrolled.</Notice>}
      {!!data?.items.length && (
        <div className="ops-table-wrap">
          <table className="ops-table">
            <caption className="collection-enrollment-caption">
              Enrolled artist accounts and scheduled catalogue checks
            </caption>
            <thead>
              <tr>
                <th scope="col">Artist account</th>
                <th scope="col">Status</th>
                <th scope="col">Last check</th>
                <th scope="col">Next check</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td>
                    <a href={item.canonicalUrl}>
                      {item.canonicalUrl.replace(/^https:\/\//, "")}
                    </a>
                  </td>
                  <td>
                    <Status
                      tone={
                        item.status === "active"
                          ? "good"
                          : item.status === "review"
                            ? "warning"
                            : "neutral"
                      }
                    >
                      {statusLabels[item.status]}
                    </Status>
                    {item.issue && (
                      <small>
                        {issues[item.issue] ?? "Review the catalogue check."}
                      </small>
                    )}
                  </td>
                  <td>{formatTime(item.lastDiscoveredAt)}</td>
                  <td>{formatTime(item.nextDiscoveryAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {(offset > 0 || data.nextOffset != null) && (
            <div className="ops-actions">
              {offset > 0 && (
                <button
                  className="ops-button-secondary"
                  onClick={() => setOffset(0)}
                >
                  First page
                </button>
              )}
              {data.nextOffset != null && (
                <button
                  className="ops-button-secondary"
                  onClick={() => setOffset(data.nextOffset ?? 0)}
                >
                  Next page
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
