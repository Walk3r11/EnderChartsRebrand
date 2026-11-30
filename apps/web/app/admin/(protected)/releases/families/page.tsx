"use client";

import Link from "next/link";
import type { FormEvent } from "react";
import { ArtworkPanel } from "../../../_components/artwork";
import {
  ArchiveControl,
  CatalogueBrowser,
  CatalogueStatus,
  Messages,
  SlugField,
  archiveAction,
  useMutation,
  value,
  type CatalogueRecord,
} from "../../../_components/catalogue";
import { Field, Panel } from "../../../_components/ui";

type Family = CatalogueRecord & {
  releases: { id: string; title: string; edition: string }[];
};

function FamilyDetails({
  record,
  readonly,
  onChange,
}: {
  record: Family | null;
  readonly: boolean;
  onChange: (id?: string) => void;
}) {
  const endpoint = `/api/v1/admin/catalog/release-families${record ? `/${record.id}` : ""}`;
  const mutation = useMutation();

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void mutation.mutate<{ id: string }>(
      endpoint,
      record ? "PATCH" : "POST",
      {
        ...(record ? {} : { slug: value(form, "slug") }),
        title: value(form, "title"),
        ...(form.has("publish") ? { publish: true } : {}),
      },
      "Release family saved.",
      ({ id }) => onChange(id),
    );
  }

  return (
    <>
      <Panel title={record?.title ?? "Add release family"}>
        {record && (
          <div className="ops-actions">
            <CatalogueStatus record={record} />
            <span className="ops-muted">{record.slug}</span>
          </div>
        )}
        {!readonly && !record?.archivedAt && (
          <form
            className="ops-form ops-divider-pad"
            onSubmit={save}
            aria-busy={mutation.pending}
          >
            <Messages {...mutation} />
            <Field label="Family title">
              <input
                name="title"
                required
                maxLength={160}
                defaultValue={record?.title}
              />
            </Field>
            {!record && <SlugField />}
            {!record?.publishedAt && (
              <label className="ops-check">
                <input type="checkbox" name="publish" />
                Make family publicly visible
              </label>
            )}
            <div className="ops-actions">
              <button
                type="submit"
                className="ops-button"
                disabled={mutation.pending}
              >
                {record ? "Save release family" : "Register release family"}
              </button>
              {record && (
                <ArchiveControl
                  pending={mutation.pending}
                  onArchive={archiveAction(endpoint, mutation, onChange)}
                />
              )}
            </div>
          </form>
        )}
        {record && (
          <section className="ops-divider-pad">
            <h3>Release editions</h3>
            {record.releases.length ? (
              <ol className="ops-sublist">
                {record.releases.map((release) => (
                  <li key={release.id}>
                    <Link href={`/admin/releases?id=${release.id}`}>
                      {release.title} · {release.edition.toLowerCase()}
                    </Link>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="ops-muted">
                No releases are registered in this family.
              </p>
            )}
          </section>
        )}
      </Panel>
      {record && (
        <ArtworkPanel
          kind="release-family"
          id={record.id}
          writable={!readonly && !record.archivedAt}
        />
      )}
    </>
  );
}

export default function ReleaseFamiliesPage() {
  return (
    <CatalogueBrowser<Family>
      kind="release-families"
      title="Release families"
      noun="release family"
      sectionLink={
        <Link href="/admin/releases" className="ops-button-secondary">
          All releases
        </Link>
      }
    >
      {(props) => <FamilyDetails {...props} />}
    </CatalogueBrowser>
  );
}
