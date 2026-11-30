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
import { Field, Notice, Panel } from "../../_components/ui";

type Kind = "ALBUM" | "EP" | "SINGLE";
type Release = CatalogueRecord & {
  kind: Kind;
  edition: "STANDARD" | "DELUXE" | "REISSUE" | "OTHER";
  artists: { id: string; displayName: string }[];
  releaseDate: string | null;
  familyId: string;
  spotifyUrl: string | null;
  soundcloudUrl: string | null;
  tracks: {
    trackId: string;
    disc: number;
    position: number;
    track: { id: string; slug: string; title: string };
  }[];
};
type TrackRow = {
  key: string;
  type: "existing" | "new";
  track: PickedRecord | null;
  title: string;
  slug: string;
  isrc: string;
  disc: number;
  position: number;
  primaryAttribution: boolean;
  confirmDistinct: boolean;
};

function emptyTrack(position: number, key: string): TrackRow {
  return {
    key,
    type: "new",
    track: null,
    title: "",
    slug: "",
    isrc: "",
    disc: 1,
    position,
    primaryAttribution: false,
    confirmDistinct: false,
  };
}

function trackPayload(
  row: TrackRow,
  allowAttribution: boolean,
  publish: boolean,
) {
  const placement = {
    disc: row.disc,
    position: row.position,
    ...(allowAttribution && row.primaryAttribution
      ? { primaryAttribution: true }
      : {}),
  };
  return row.type === "existing"
    ? { ...placement, trackId: row.track?.id }
    : {
        ...placement,
        newTrack: {
          title: row.title.trim(),
          slug: row.slug.trim(),
          ...(row.isrc.trim() ? { isrc: row.isrc.trim().toUpperCase() } : {}),
          ...(row.confirmDistinct ? { confirmDistinctTrack: true } : {}),
          ...(publish ? { publish: true } : {}),
        },
      };
}

function ReleaseTracklist({
  rows,
  onChange,
  creating,
  attribution,
}: {
  rows: TrackRow[];
  onChange: (value: TrackRow[]) => void;
  creating: boolean;
  attribution: boolean;
}) {
  const update = (key: string, data: Partial<TrackRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...data } : row)));

  return (
    <fieldset className="ops-fieldset">
      <legend>Ordered tracklist</legend>
      {!rows.length && <p className="ops-muted">No tracks in this release.</p>}
      {rows.map((row, index) => (
        <fieldset className="ops-fieldset ops-track-row" key={row.key}>
          <legend>Track {index + 1}</legend>
          <div className="ops-form-row">
            <Field label="Disc">
              <input
                type="number"
                min={1}
                max={20}
                step={1}
                required
                value={row.disc || ""}
                onChange={(event) =>
                  update(row.key, { disc: Number(event.target.value) })
                }
              />
            </Field>
            <Field label="Position">
              <input
                type="number"
                min={1}
                max={300}
                step={1}
                required
                value={row.position || ""}
                onChange={(event) =>
                  update(row.key, { position: Number(event.target.value) })
                }
              />
            </Field>
          </div>
          {creating && (
            <Field label={`Track ${index + 1} source`}>
              <select
                value={row.type}
                onChange={(event) =>
                  update(row.key, {
                    type: event.target.value === "new" ? "new" : "existing",
                  })
                }
              >
                <option value="new">Create a song</option>
                <option value="existing">Use an existing song</option>
              </select>
            </Field>
          )}
          {row.type === "existing" ? (
            <RecordPicker
              kind="tracks"
              label={`Song for track ${index + 1}`}
              value={row.track}
              onChange={(track) => update(row.key, { track })}
              required
            />
          ) : (
            <>
              <Field label={`Track ${index + 1} title`}>
                <input
                  required
                  maxLength={160}
                  value={row.title}
                  onChange={(event) =>
                    update(row.key, { title: event.target.value })
                  }
                />
              </Field>
              <Field label={`Track ${index + 1} identifier`}>
                <input
                  required
                  maxLength={100}
                  pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                  value={row.slug}
                  onChange={(event) =>
                    update(row.key, { slug: event.target.value })
                  }
                />
              </Field>
              <Field label={`Track ${index + 1} ISRC`}>
                <input
                  maxLength={12}
                  pattern="[A-Za-z]{2}[A-Za-z0-9]{3}[0-9]{7}"
                  value={row.isrc}
                  onChange={(event) =>
                    update(row.key, { isrc: event.target.value })
                  }
                />
              </Field>
              <label className="ops-check">
                <input
                  type="checkbox"
                  checked={row.confirmDistinct}
                  onChange={(event) =>
                    update(row.key, { confirmDistinct: event.target.checked })
                  }
                />
                Confirm a distinct performance if the title and primary artist
                match
              </label>
            </>
          )}
          {attribution && (
            <label className="ops-check">
              <input
                type="checkbox"
                checked={row.primaryAttribution}
                onChange={(event) =>
                  update(row.key, { primaryAttribution: event.target.checked })
                }
              />
              Make this the primary release family
            </label>
          )}
          <button
            className="ops-button-secondary ops-remove-track"
            type="button"
            aria-label={`Remove track ${index + 1}`}
            disabled={creating && rows.length === 1}
            onClick={() => onChange(rows.filter(({ key }) => key !== row.key))}
          >
            Remove track
          </button>
        </fieldset>
      ))}
      <button
        className="ops-button-secondary"
        type="button"
        disabled={rows.length >= 100}
        onClick={() => {
          const position =
            Math.max(
              0,
              ...rows
                .filter((row) => row.disc === 1)
                .map((row) => row.position),
            ) + 1;
          const row = emptyTrack(position, window.crypto.randomUUID());
          onChange([...rows, creating ? row : { ...row, type: "existing" }]);
        }}
      >
        Add track
      </button>
    </fieldset>
  );
}

function ReleaseDetails({
  record,
  readonly,
  onChange,
}: {
  record: Release | null;
  readonly: boolean;
  onChange: (id?: string) => void;
}) {
  const editable = !readonly && !record?.archivedAt;
  const mutation = useMutation();
  const [problem, setProblem] = useState("");
  const [kind, setKind] = useState<Kind>(record?.kind ?? "ALBUM");
  const [familyMode, setFamilyMode] = useState<"new" | "existing">("new");
  const [family, setFamily] = useState<PickedRecord | null>(null);
  const [credits, setCredits] = useState<PickedRecord[]>(
    () =>
      record?.artists.map((artist) => ({
        id: artist.id,
        label: artist.displayName,
      })) ?? [],
  );
  const [rows, setRows] = useState<TrackRow[]>(() =>
    record
      ? record.tracks.map((item) => ({
          ...emptyTrack(item.position, `${item.disc}-${item.position}`),
          disc: item.disc,
          type: "existing",
          track: { id: item.trackId, label: item.track.title },
        }))
      : [emptyTrack(1, "first")],
  );

  const endpoint = record
    ? `/api/v1/admin/catalog/releases/${record.id}`
    : "/api/v1/admin/catalog/releases/register";
  const canAssign = !record && kind !== "SINGLE";
  const asksAttribution =
    canAssign && rows.some((row) => row.primaryAttribution);

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem("");
    const form = new FormData(event.currentTarget);
    const published = form.has("publish");
    if (
      (!record && familyMode === "existing" && !family) ||
      rows.some((row) => row.type === "existing" && !row.track)
    ) {
      setProblem(
        "Select the existing catalogue records before registering this release.",
      );
      return;
    }
    if (
      new Set(rows.map((row) => `${row.disc}:${row.position}`)).size !==
      rows.length
    ) {
      setProblem("Each track needs a unique position on its disc.");
      return;
    }
    const releaseDate = value(form, "releaseDate");
    const effectiveFrom = value(form, "effectiveFrom");
    if (
      asksAttribution &&
      (!releaseDate || !effectiveFrom || effectiveFrom < releaseDate)
    ) {
      setProblem(
        "The effective attribution date must be on or after the release date.",
      );
      return;
    }
    void mutation.mutate<{ id: string }>(
      endpoint,
      record ? "PATCH" : "POST",
      {
        ...(!record
          ? {
              slug: value(form, "slug"),
              kind,
              edition: value(form, "edition"),
              ...(familyMode === "existing"
                ? { familyId: family?.id }
                : {
                    newFamily: {
                      title: value(form, "familyTitle"),
                      slug: value(form, "familySlug"),
                      ...(published ? { publish: true } : {}),
                    },
                  }),
              ...(asksAttribution ? { effectiveFrom } : {}),
            }
          : {}),
        title: value(form, "title"),
        releaseDate: releaseDate || null,
        spotifyUrl: value(form, "spotifyUrl") || null,
        soundcloudUrl: value(form, "soundcloudUrl") || null,
        artistIds: credits.map(({ id }) => id),
        tracks: rows.map((row) => trackPayload(row, canAssign, published)),
        ...(published ? { publish: true } : {}),
      },
      record ? "Release updated." : "Release and tracklist registered.",
      ({ id }) => onChange(id),
    );
  }

  return (
    <>
      {editable && (
        <RecordJumps
          sections={[
            { id: "release-info", label: "Release details" },
            { id: "release-credits", label: "Artist credits" },
            { id: "release-tracklist", label: "Tracklist" },
            ...(record ? [{ id: "release-artwork", label: "Artwork" }] : []),
          ]}
        />
      )}
      <Panel
        title={record ? (record.title ?? record.slug) : "Register release"}
      >
        {record && (
          <div className="ops-actions">
            <CatalogueStatus record={record} />
            <span className="ops-muted">
              {record.slug} · {record.kind.toLowerCase()} ·{" "}
              {record.edition.toLowerCase()}
            </span>
          </div>
        )}
        {editable ? (
          <form
            className="ops-form ops-divider-pad"
            onSubmit={save}
            aria-busy={mutation.pending}
          >
            {problem && <Notice kind="error">{problem}</Notice>}
            <Messages {...mutation} />
            <div id="release-info" className="catalogue-form-section">
              <Field label="Release title">
                <input
                  name="title"
                  required
                  maxLength={160}
                  defaultValue={record?.title}
                />
              </Field>
              {!record && (
                <>
                  <SlugField />
                  <div className="ops-form-row">
                    <Field label="Release type">
                      <select
                        value={kind}
                        onChange={(event) =>
                          setKind(event.target.value as Kind)
                        }
                      >
                        <option value="ALBUM">Album</option>
                        <option value="EP">EP</option>
                        <option value="SINGLE">Single</option>
                      </select>
                    </Field>
                    <Field label="Edition">
                      <select name="edition">
                        <option value="STANDARD">Standard</option>
                        <option value="DELUXE">Deluxe</option>
                        <option value="REISSUE">Re-release</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </Field>
                  </div>
                  <fieldset className="ops-fieldset">
                    <legend>Release family</legend>
                    <Field label="Family selection">
                      <select
                        value={familyMode}
                        onChange={(event) =>
                          setFamilyMode(
                            event.target.value === "new" ? "new" : "existing",
                          )
                        }
                      >
                        <option value="new">Create a release family</option>
                        <option value="existing">Use an existing family</option>
                      </select>
                    </Field>
                    {familyMode === "existing" ? (
                      <RecordPicker
                        kind="release-families"
                        label="Existing release family"
                        value={family}
                        onChange={setFamily}
                        required
                      />
                    ) : (
                      <>
                        <Field label="Family title">
                          <input name="familyTitle" required maxLength={160} />
                        </Field>
                        <Field label="Family identifier">
                          <input
                            name="familySlug"
                            required
                            maxLength={100}
                            pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
                          />
                        </Field>
                      </>
                    )}
                  </fieldset>
                </>
              )}
              <Field label="Release date">
                <input
                  name="releaseDate"
                  type="date"
                  defaultValue={record?.releaseDate ?? ""}
                  required={asksAttribution}
                />
              </Field>
            </div>
            <div id="release-credits" className="catalogue-form-section">
              <CreditPicker credits={credits} onChange={setCredits} />
            </div>
            <fieldset className="ops-fieldset">
              <legend>Platform links</legend>
              <div className="ops-form-row">
                <Field label="Spotify release URL">
                  <input
                    name="spotifyUrl"
                    type="url"
                    maxLength={350}
                    defaultValue={record?.spotifyUrl ?? ""}
                  />
                </Field>
                <Field label="SoundCloud release URL">
                  <input
                    name="soundcloudUrl"
                    type="url"
                    maxLength={350}
                    defaultValue={record?.soundcloudUrl ?? ""}
                  />
                </Field>
              </div>
            </fieldset>
            <div id="release-tracklist" className="catalogue-form-section">
              <ReleaseTracklist
                rows={rows}
                onChange={setRows}
                creating={!record}
                attribution={canAssign}
              />
              {asksAttribution && (
                <Field
                  label="Attribution effective date (UTC)"
                  hint="The same effective date applies to the chosen tracks."
                >
                  <input name="effectiveFrom" type="date" required />
                </Field>
              )}
            </div>
            {!record?.publishedAt && (
              <label className="ops-check">
                <input name="publish" type="checkbox" />
                Make release publicly visible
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
                    ? "Save release"
                    : "Register release"}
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
            <>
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
                {record.spotifyUrl && (
                  <div>
                    <dt>Spotify release URL</dt>
                    <dd>{record.spotifyUrl}</dd>
                  </div>
                )}
                {record.soundcloudUrl && (
                  <div>
                    <dt>SoundCloud release URL</dt>
                    <dd>{record.soundcloudUrl}</dd>
                  </div>
                )}
              </dl>
              <h3 className="ops-divider-pad">Tracklist</h3>
              {record.tracks.length ? (
                <ol className="ops-sublist">
                  {record.tracks.map((item) => (
                    <li key={`${item.disc}-${item.position}`}>
                      <Link href={`/admin/tracks?id=${item.trackId}`}>
                        {item.disc}.{item.position} {item.track.title}
                      </Link>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="ops-muted">No tracks in this release.</p>
              )}
            </>
          )
        )}
      </Panel>
      {record && (
        <div id="release-artwork" className="catalogue-section">
          <ArtworkPanel kind="release" id={record.id} writable={editable} />
        </div>
      )}
    </>
  );
}

export function Releases({
  initialId,
  artistId,
}: {
  initialId?: string | undefined;
  artistId?: string | undefined;
}) {
  return (
    <CatalogueBrowser<Release>
      kind="releases"
      title="Releases"
      noun="release"
      initialId={initialId}
      artistId={artistId}
      sectionLink={
        <Link href="/admin/releases/families" className="ops-button-secondary">
          Release families
        </Link>
      }
      summarize={(item) => (
        <>
          {item.kind === "EP"
            ? "EP"
            : item.kind === "ALBUM"
              ? "Album"
              : "Single"}{" "}
          ·{" "}
          {item.artists.map((artist) => artist.displayName).join(", ") ||
            item.slug}
        </>
      )}
    >
      {(props) => <ReleaseDetails {...props} />}
    </CatalogueBrowser>
  );
}
