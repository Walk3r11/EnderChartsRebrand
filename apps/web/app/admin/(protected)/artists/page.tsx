"use client";

import Link from "next/link";
import type { FormEvent } from "react";
import { ArtworkPanel } from "../../_components/artwork";
import {
  ArchiveControl,
  CatalogueBrowser,
  CatalogueStatus,
  Messages,
  RecordJumps,
  SlugField,
  archiveAction,
  value,
  useMutation,
  type CatalogueRecord,
} from "../../_components/catalogue";
import { Field, Panel } from "../../_components/ui";

const profiles = [
  ["spotify", "Spotify"],
  ["soundcloud", "SoundCloud"],
  ["x", "X / Twitter"],
  ["tiktok", "TikTok"],
] as const;

type Artist = CatalogueRecord & {
  biography: string | null;
  profiles: { platform: string; url: string }[];
  tracks: { id: string; title: string }[];
  releases: { id: string; title: string }[];
};

function ArtistDetails({
  record,
  readonly,
  onChange,
}: {
  record: Artist | null;
  readonly: boolean;
  onChange: (id?: string) => void;
}) {
  const mutation = useMutation();
  const endpoint = `/api/v1/admin/catalog/artists${record ? `/${record.id}` : ""}`;
  const editable = !readonly && !record?.archivedAt;

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void mutation.mutate<{ id: string }>(
      endpoint,
      record ? "PATCH" : "POST",
      {
        ...(record ? {} : { slug: value(form, "slug") }),
        displayName: value(form, "displayName"),
        biography: value(form, "biography") || null,
        profiles: profiles.flatMap(([platform]) => {
          const url = value(form, platform);
          return url ? [{ platform, url }] : [];
        }),
        ...(form.has("distinct") ? { confirmDistinctName: true } : {}),
        ...(form.has("publish") ? { publish: true } : {}),
      },
      record ? "Artist updated." : "Artist registered.",
      ({ id }) => onChange(id),
    );
  }

  return (
    <>
      {record && (
        <RecordJumps
          sections={[
            { id: "artist-profile", label: "Artist profile" },
            { id: "artist-discography", label: "Discography and credits" },
            { id: "artist-artwork", label: "Artwork" },
          ]}
        />
      )}
      <div id="artist-profile" className="catalogue-section">
        <Panel
          title={record ? (record.displayName ?? record.slug) : "Add artist"}
        >
          {record && (
            <div className="ops-actions">
              <CatalogueStatus record={record} />
              <span className="ops-muted">{record.slug}</span>
            </div>
          )}
          {editable ? (
            <>
              <form
                className="ops-form ops-divider-pad"
                onSubmit={save}
                aria-busy={mutation.pending}
              >
                <Messages {...mutation} />
                <Field label="Display name">
                  <input
                    name="displayName"
                    defaultValue={record?.displayName}
                    maxLength={160}
                    required
                  />
                </Field>
                {!record && <SlugField />}
                <Field label="Biography">
                  <textarea
                    name="biography"
                    defaultValue={record?.biography ?? ""}
                    maxLength={2_000}
                  />
                </Field>
                <fieldset className="ops-fieldset">
                  <legend>Public artist links</legend>
                  {profiles.map(([platform, label]) => (
                    <Field label={`${label} artist link`} key={platform}>
                      <input
                        name={platform}
                        type="url"
                        maxLength={350}
                        defaultValue={
                          record?.profiles.find(
                            (profile) => profile.platform === platform,
                          )?.url ?? ""
                        }
                      />
                    </Field>
                  ))}
                </fieldset>
                <label className="ops-check">
                  <input name="distinct" type="checkbox" />
                  Confirm a distinct artist if this name already exists
                </label>
                {!record?.publishedAt && (
                  <label className="ops-check">
                    <input name="publish" type="checkbox" />
                    Make artist publicly visible
                  </label>
                )}
                <div className="ops-actions">
                  <button
                    className="ops-button"
                    type="submit"
                    disabled={mutation.pending}
                  >
                    {mutation.pending
                      ? "Saving…"
                      : record
                        ? "Save artist"
                        : "Register artist"}
                  </button>
                  {record && (
                    <ArchiveControl
                      pending={mutation.pending}
                      onArchive={archiveAction(endpoint, mutation, onChange)}
                    />
                  )}
                </div>
              </form>
            </>
          ) : (
            record && (
              <dl className="ops-activity-list">
                <div>
                  <dt>Biography</dt>
                  <dd>{record.biography || "Unavailable"}</dd>
                </div>
                {record.profiles.map((profile) => (
                  <div key={profile.platform}>
                    <dt>
                      {profiles.find(
                        ([key]) => key === profile.platform,
                      )?.[1] ?? profile.platform}
                    </dt>
                    <dd>{profile.url}</dd>
                  </div>
                ))}
              </dl>
            )
          )}
        </Panel>
      </div>
      {record && (
        <div id="artist-artwork" className="catalogue-section">
          <ArtworkPanel kind="artist" id={record.id} writable={editable} />
        </div>
      )}
      {record && (
        <div id="artist-discography" className="catalogue-section">
          <Panel title="Discography and collaborations">
            <p className="ops-muted">
              Artist credit order and track listings are managed on the song and
              release forms.
            </p>
            <div className="ops-actions ops-divider-pad">
              <Link
                className="ops-button-secondary"
                href={`/admin/tracks?artistId=${record.id}`}
              >
                Browse credited songs
              </Link>
              <Link
                className="ops-button-secondary"
                href={`/admin/releases?artistId=${record.id}`}
              >
                Browse discography
              </Link>
            </div>
            <div className="ops-grid ops-divider-pad">
              <section>
                <h3>Credited songs</h3>
                {record.tracks.length ? (
                  <ul className="ops-sublist">
                    {record.tracks.slice(0, 10).map((song) => (
                      <li key={song.id}>
                        <Link href={`/admin/tracks?id=${song.id}`}>
                          {song.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="ops-muted">No song credits.</p>
                )}
              </section>
              <section>
                <h3>Credited releases</h3>
                {record.releases.length ? (
                  <ul className="ops-sublist">
                    {record.releases.slice(0, 10).map((release) => (
                      <li key={release.id}>
                        <Link href={`/admin/releases?id=${release.id}`}>
                          {release.title}
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="ops-muted">No release credits.</p>
                )}
              </section>
            </div>
          </Panel>
        </div>
      )}
    </>
  );
}

export default function ArtistsPage() {
  return (
    <CatalogueBrowser<Artist> kind="artists" title="Artists" noun="artist">
      {(props) => <ArtistDetails {...props} />}
    </CatalogueBrowser>
  );
}
