"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { ArtworkPanel } from "../../_components/artwork";
import {
  ArchiveControl,
  CatalogueBrowser,
  CatalogueStatus,
  CreditPicker,
  Messages,
  RecordPicker,
  RecordJumps,
  SlugField,
  archiveAction,
  useMutation,
  value,
  type CatalogueRecord,
  type PickedRecord,
} from "../../_components/catalogue";
import { Field, Panel, Status } from "../../_components/ui";

type EffectivePeriod = {
  id: string;
  effectiveFrom: string;
  effectiveUntil: string | null;
};
type Recording = EffectivePeriod & {
  recordingId: string;
  platform: "SPOTIFY" | "SOUNDCLOUD";
  externalId: string;
  url: string | null;
  isPrimary: boolean;
};
type Attribution = EffectivePeriod & { familyId: string; familyTitle: string };
type Song = CatalogueRecord & {
  releaseDate: string | null;
  explicit: boolean | null;
  isrc: string | null;
  artists: { id: string; displayName: string }[];
  trackingPlatforms?: string[];
  releases: { id: string; title: string }[];
  recordings: Recording[];
  attributions: Attribution[];
};

function platformName(platform: string) {
  return platform === "SPOTIFY" ? "Spotify" : "SoundCloud";
}

function EffectiveEnd({
  endpoint,
  from,
  onChange,
}: {
  endpoint: string;
  from: string;
  onChange: () => void;
}) {
  const mutation = useMutation();

  function end(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void mutation.mutate(
      endpoint,
      "PATCH",
      { effectiveUntil: value(form, "until") },
      "Effective end recorded.",
      () => onChange(),
    );
  }

  return (
    <details className="ops-details">
      <summary>End this assignment</summary>
      <form className="ops-form" onSubmit={end} aria-busy={mutation.pending}>
        <Messages {...mutation} />
        <Field
          label="End date (exclusive UTC)"
          hint={`Choose a date after ${from}.`}
        >
          <input type="date" name="until" required min={from} />
        </Field>
        <button
          type="submit"
          className="ops-button-secondary"
          disabled={mutation.pending}
        >
          Confirm ending date
        </button>
      </form>
    </details>
  );
}

function Recordings({
  record,
  editable,
  onChange,
}: {
  record: Song;
  editable: boolean;
  onChange: () => void;
}) {
  const endpoint = "/api/v1/admin/catalog/track-recordings";
  const mutation = useMutation();

  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const url = value(form, "url");
    const until = value(form, "until");
    void mutation.mutate(
      endpoint,
      "POST",
      {
        trackId: record.id,
        platform: value(form, "platform"),
        externalId: value(form, "externalId"),
        ...(url ? { url } : {}),
        effectiveFrom: value(form, "from"),
        ...(until ? { effectiveUntil: until } : {}),
        primary: form.has("primary"),
      },
      "Recording mapped to this song.",
      () => onChange(),
    );
  }

  return (
    <Panel
      title="Platform recordings"
      description="A primary assignment enrolls a recording from its effective UTC date. Use a secondary assignment for a non-counting alternate upload."
    >
      {record.recordings.length === 0 && (
        <p className="ops-muted">No platform recordings are mapped.</p>
      )}
      {record.recordings.map((recording) => (
        <section className="ops-record" key={recording.id}>
          <h3>{platformName(recording.platform)}</h3>
          <div className="ops-actions">
            <Status tone={recording.isPrimary ? "good" : "neutral"}>
              {recording.isPrimary ? "Primary" : "Secondary"}
            </Status>
            <span className="ops-muted">{recording.externalId}</span>
          </div>
          <p className="ops-muted">
            {recording.effectiveFrom} to{" "}
            {recording.effectiveUntil ?? "open-ended"} UTC
          </p>
          {recording.url && <p className="ops-muted">{recording.url}</p>}
          <div className="ops-actions ops-divider-pad">
            {editable && (
              <Link
                className="ops-button-secondary"
                href={`/admin/intake?recordingId=${recording.recordingId}`}
              >
                Enter observation
              </Link>
            )}
          </div>
          {editable && !recording.effectiveUntil && (
            <EffectiveEnd
              endpoint={`${endpoint}/${recording.id}`}
              from={recording.effectiveFrom}
              onChange={onChange}
            />
          )}
        </section>
      ))}
      {editable && (
        <details className="ops-details ops-divider-pad">
          <summary>Map a recording</summary>
          <form
            className="ops-form"
            onSubmit={connect}
            aria-busy={mutation.pending}
          >
            <Messages {...mutation} />
            <div className="ops-form-row">
              <Field label="Platform">
                <select name="platform">
                  <option value="SPOTIFY">Spotify</option>
                  <option value="SOUNDCLOUD">SoundCloud</option>
                </select>
              </Field>
              <Field label="Platform recording identifier">
                <input name="externalId" required maxLength={200} />
              </Field>
            </div>
            <Field label="Public recording URL">
              <input name="url" type="url" maxLength={350} />
            </Field>
            <div className="ops-form-row">
              <Field label="Effective date (UTC)">
                <input name="from" type="date" required />
              </Field>
              <Field label="End date (exclusive UTC)">
                <input name="until" type="date" />
              </Field>
            </div>
            <label className="ops-check">
              <input type="checkbox" name="primary" defaultChecked />
              Primary tracking assignment
            </label>
            <button
              type="submit"
              className="ops-button"
              disabled={mutation.pending}
            >
              Save recording mapping
            </button>
          </form>
        </details>
      )}
    </Panel>
  );
}

function Attributions({
  record,
  editable,
  onChange,
}: {
  record: Song;
  editable: boolean;
  onChange: () => void;
}) {
  const endpoint = "/api/v1/admin/catalog/release-attributions";
  const mutation = useMutation();
  const [family, setFamily] = useState<PickedRecord | null>(null);

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!family) return;
    const form = new FormData(event.currentTarget);
    const until = value(form, "until");
    void mutation.mutate(
      endpoint,
      "POST",
      {
        trackId: record.id,
        familyId: family.id,
        effectiveFrom: value(form, "from"),
        ...(until ? { effectiveUntil: until } : {}),
      },
      "Effective-dated attribution saved.",
      () => onChange(),
    );
  }

  return (
    <Panel
      title="Release attribution"
      description="Attribute this recording’s gains to one eligible album or EP family per chart day."
    >
      {record.releases.length > 0 && (
        <ul className="ops-sublist">
          {record.releases.map((release) => (
            <li key={release.id}>
              <Link href={`/admin/releases?id=${release.id}`}>
                {release.title}
              </Link>
            </li>
          ))}
        </ul>
      )}
      {record.attributions.length === 0 && (
        <p className="ops-muted">No primary release attribution.</p>
      )}
      {record.attributions.map((item) => (
        <section className="ops-record" key={item.id}>
          <h3>{item.familyTitle}</h3>
          <p className="ops-muted">
            {item.effectiveFrom} to {item.effectiveUntil ?? "open-ended"} UTC
          </p>
          {editable && !item.effectiveUntil && (
            <EffectiveEnd
              endpoint={`${endpoint}/${item.id}`}
              from={item.effectiveFrom}
              onChange={onChange}
            />
          )}
        </section>
      ))}
      {editable && (
        <details className="ops-details ops-divider-pad">
          <summary>Add primary attribution</summary>
          <form
            className="ops-form"
            onSubmit={add}
            aria-busy={mutation.pending}
          >
            <Messages {...mutation} />
            <RecordPicker
              kind="release-families"
              label="Release family"
              value={family}
              onChange={setFamily}
              required
            />
            <div className="ops-form-row">
              <Field label="Effective date (UTC)">
                <input type="date" name="from" required />
              </Field>
              <Field label="End date (exclusive UTC)">
                <input type="date" name="until" />
              </Field>
            </div>
            <button
              className="ops-button"
              type="submit"
              disabled={mutation.pending}
            >
              Save primary attribution
            </button>
          </form>
        </details>
      )}
    </Panel>
  );
}

function SongDetails({
  record,
  readonly,
  onChange,
}: {
  record: Song | null;
  readonly: boolean;
  onChange: (id?: string) => void;
}) {
  const endpoint = `/api/v1/admin/catalog/tracks${record ? `/${record.id}` : ""}`;
  const mutation = useMutation();
  const [credits, setCredits] = useState<PickedRecord[]>(
    () =>
      record?.artists.map((artist) => ({
        id: artist.id,
        label: artist.displayName,
      })) ?? [],
  );
  const editable = !readonly && !record?.archivedAt;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const explicit = value(form, "explicit");
    void mutation.mutate<{ id: string }>(
      endpoint,
      record ? "PATCH" : "POST",
      {
        ...(record ? {} : { slug: value(form, "slug") }),
        title: value(form, "title"),
        releaseDate: value(form, "releaseDate") || null,
        isrc: value(form, "isrc").toUpperCase() || null,
        explicit: explicit ? explicit === "yes" : null,
        artistIds: credits.map(({ id }) => id),
        ...(form.has("distinct") ? { confirmDistinctTrack: true } : {}),
        ...(form.has("publish") ? { publish: true } : {}),
      },
      record ? "Song updated." : "Song registered.",
      ({ id }) => onChange(id),
    );
  }

  return (
    <>
      {record && (
        <RecordJumps
          sections={[
            { id: "song-details", label: "Song details" },
            { id: "platform-recordings", label: "Platform recordings" },
            { id: "song-artwork", label: "Artwork" },
            { id: "release-attribution", label: "Release attribution" },
          ]}
        />
      )}
      <div id="song-details" className="catalogue-section">
        <Panel title={record ? (record.title ?? record.slug) : "Add song"}>
          {record && (
            <div className="ops-actions">
              <CatalogueStatus record={record} />
              <span className="ops-muted">{record.slug}</span>
            </div>
          )}
          {editable ? (
            <form
              className="ops-form ops-divider-pad"
              onSubmit={save}
              aria-busy={mutation.pending}
            >
              <Messages {...mutation} />
              <Field label="Track title">
                <input
                  name="title"
                  defaultValue={record?.title}
                  required
                  maxLength={160}
                />
              </Field>
              {!record && <SlugField />}
              <CreditPicker credits={credits} onChange={setCredits} />
              <div className="ops-form-row">
                <Field label="Release date">
                  <input
                    type="date"
                    name="releaseDate"
                    defaultValue={record?.releaseDate ?? ""}
                  />
                </Field>
                <Field label="ISRC" hint="12 characters, with no hyphens.">
                  <input
                    name="isrc"
                    defaultValue={record?.isrc ?? ""}
                    pattern="[A-Za-z]{2}[A-Za-z0-9]{3}[0-9]{7}"
                    maxLength={12}
                  />
                </Field>
              </div>
              <Field label="Explicit content">
                <select
                  name="explicit"
                  defaultValue={
                    record?.explicit == null
                      ? ""
                      : record.explicit
                        ? "yes"
                        : "no"
                  }
                >
                  <option value="">Unknown</option>
                  <option value="no">No</option>
                  <option value="yes">Yes</option>
                </select>
              </Field>
              <label className="ops-check">
                <input type="checkbox" name="distinct" />
                Confirm a distinct performance if the title and primary artist
                match
              </label>
              {!record?.publishedAt && (
                <label className="ops-check">
                  <input type="checkbox" name="publish" />
                  Make song publicly visible
                </label>
              )}
              <div className="ops-actions">
                <button
                  type="submit"
                  className="ops-button"
                  disabled={mutation.pending}
                >
                  {mutation.pending
                    ? "Saving…"
                    : record
                      ? "Save song"
                      : "Register song"}
                </button>
                {record && (
                  <ArchiveControl
                    pending={mutation.pending}
                    onArchive={archiveAction(endpoint, mutation, onChange)}
                  />
                )}
              </div>
            </form>
          ) : (
            record && (
              <dl className="ops-activity-list">
                <div>
                  <dt>Artist credits</dt>
                  <dd>
                    {record.artists
                      .map((artist) => artist.displayName)
                      .join(", ") || "None"}
                  </dd>
                </div>
                <div>
                  <dt>Release date</dt>
                  <dd>{record.releaseDate ?? "Unknown"}</dd>
                </div>
                <div>
                  <dt>ISRC</dt>
                  <dd>{record.isrc ?? "Unknown"}</dd>
                </div>
              </dl>
            )
          )}
        </Panel>
      </div>
      {record && (
        <div id="song-artwork" className="catalogue-section">
          <ArtworkPanel kind="track" id={record.id} writable={editable} />
        </div>
      )}
      {record && (
        <>
          <div id="platform-recordings" className="catalogue-section">
            <Recordings
              record={record}
              editable={editable}
              onChange={onChange}
            />
          </div>
          <div id="release-attribution" className="catalogue-section">
            <Attributions
              record={record}
              editable={editable}
              onChange={onChange}
            />
          </div>
        </>
      )}
    </>
  );
}

export function Tracks({
  initialId,
  artistId,
}: {
  initialId?: string | undefined;
  artistId?: string | undefined;
}) {
  return (
    <CatalogueBrowser<Song>
      kind="tracks"
      title="Songs"
      noun="song"
      initialId={initialId}
      artistId={artistId}
      summarize={(item) => (
        <>
          {item.artists.map((artist) => artist.displayName).join(", ") ||
            item.slug}
          {item.trackingPlatforms?.length
            ? ` · ${item.trackingPlatforms.map(platformName).join(" + ")}`
            : " · Untracked"}
        </>
      )}
    >
      {(props) => <SongDetails {...props} />}
    </CatalogueBrowser>
  );
}
