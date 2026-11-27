"use client";

import { useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, errorMessage } from "./client";
import "../catalogue.css";
import { AdminTitle, Field, Notice, Status, useAdmin, useResource } from "./ui";

export type Paged<T> = { items: T[]; nextOffset: number | null };
export type CatalogueKind =
  "artists" | "tracks" | "releases" | "release-families";
export type CatalogueRecord = {
  id: string;
  slug: string;
  title?: string;
  displayName?: string;
  publishedAt: string | null;
  archivedAt: string | null;
  artworkRef?: "fictional-placeholder" | null;
};

export function recordName(
  record: Pick<CatalogueRecord, "title" | "displayName" | "slug">,
) {
  return record.displayName ?? record.title ?? record.slug;
}

export function CatalogueStatus({
  record,
}: {
  record: Pick<CatalogueRecord, "publishedAt" | "archivedAt">;
}) {
  return record.archivedAt ? (
    <Status tone="warning">Archived</Status>
  ) : record.publishedAt ? (
    <Status tone="good">Public</Status>
  ) : (
    <Status>Private</Status>
  );
}

export function useMutation() {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const [success, setSuccess] = useState("");

  async function mutate<T>(
    path: string,
    method: string,
    body: unknown,
    message: string,
    after?: (data: T) => void,
  ) {
    setProblem("");
    setSuccess("");
    setPending(true);
    try {
      const result = await api<T>(path, { method, body });
      after?.(result);
      setSuccess(message);
      return true;
    } catch (error) {
      setProblem(errorMessage(error));
      return false;
    } finally {
      setPending(false);
    }
  }

  return { mutate, pending, success, problem };
}

export function Messages({
  problem,
  success,
}: {
  problem: string;
  success: string;
}) {
  return (
    <>
      {problem && <Notice kind="error">{problem}</Notice>}
      {success && <Notice kind="success">{success}</Notice>}
    </>
  );
}

export function archiveAction(
  path: string,
  mutation: ReturnType<typeof useMutation>,
  onChange: () => void,
) {
  return () =>
    void mutation.mutate(
      path,
      "PATCH",
      { archive: true },
      "Archived. Existing catalogue and chart history is retained.",
      () => onChange(),
    );
}

export function ArchiveControl({
  onArchive,
  pending,
}: {
  onArchive: () => void;
  pending: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  return confirm ? (
    <div className="ops-actions">
      <button
        className="ops-button-danger"
        type="button"
        disabled={pending}
        onClick={() => {
          onArchive();
          setConfirm(false);
        }}
      >
        Confirm archive
      </button>
      <button
        className="ops-button-secondary"
        type="button"
        onClick={() => setConfirm(false)}
      >
        Cancel
      </button>
    </div>
  ) : (
    <button
      className="ops-button-secondary"
      type="button"
      disabled={pending}
      onClick={() => setConfirm(true)}
    >
      Archive record
    </button>
  );
}

function catalogPath(
  kind: CatalogueKind,
  q: string,
  offset: number,
  sort: string,
  limit: number,
  artistId?: string,
) {
  const query = new URLSearchParams({
    sort,
    offset: String(offset),
    limit: String(limit),
  });
  if (q) query.set("q", q);
  if (artistId) query.set("artistId", artistId);
  return `/api/v1/admin/catalog/${kind}?${query}`;
}

export function CatalogueBrowser<T extends CatalogueRecord>({
  kind,
  title,
  noun,
  children,
  summarize,
  initialId,
  artistId,
  sectionLink,
}: {
  kind: CatalogueKind;
  title: string;
  noun: string;
  children: (props: {
    record: T | null;
    readonly: boolean;
    onChange: (id?: string) => void;
  }) => ReactNode;
  summarize?: (item: T) => ReactNode;
  initialId?: string | undefined;
  artistId?: string | undefined;
  sectionLink?: ReactNode;
}) {
  const { can } = useAdmin();
  const allowWrite = can("catalog.write");
  const [query, setQuery] = useState({ q: "", sort: "name", offset: 0 });
  const [selected, setSelected] = useState<string | null>(initialId ?? null);
  const [notice, setNotice] = useState(false);
  const editor = useRef<HTMLElement>(null);
  const browser = useRef<HTMLElement>(null);
  const list = useResource<Paged<T>>(
    catalogPath(kind, query.q, query.offset, query.sort, 15, artistId),
  );
  const detail = useResource<T>(
    selected && selected !== "new"
      ? `/api/v1/admin/catalog/${kind}/${selected}`
      : null,
  );

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setQuery({
      q: String(form.get("q") ?? "").trim(),
      sort: String(form.get("sort") ?? "name"),
      offset: 0,
    });
  }

  function open(id: string) {
    setSelected(id);
    setNotice(false);
    requestAnimationFrame(() => editor.current?.focus());
  }

  function changed(id?: string) {
    if (typeof id === "string") setSelected(id);
    setNotice(true);
    list.reload();
    detail.reload();
  }

  return (
    <>
      <AdminTitle
        title={title}
        description={
          artistId
            ? "Showing catalogue records credited to the selected artist."
            : undefined
        }
        action={
          (allowWrite || sectionLink) && (
            <div className="ops-actions">
              {sectionLink}
              {allowWrite && (
                <button
                  type="button"
                  className="ops-button"
                  onClick={() => open("new")}
                >
                  Add {noun}
                </button>
              )}
            </div>
          )
        }
      />
      {notice && (
        <div className="ops-notice-space">
          <Notice kind="success">Catalogue changes saved.</Notice>
        </div>
      )}
      <div className="catalogue-workbench" data-editing={Boolean(selected)}>
        <section
          aria-labelledby="catalogue-results-heading"
          className="ops-panel catalogue-browser"
          ref={browser}
          tabIndex={-1}
        >
          <div className="catalogue-browser-header">
            <h2 id="catalogue-results-heading">
              {query.q ? "Search results" : `All ${title.toLowerCase()}`}
            </h2>
            <form className="catalogue-filter" role="search" onSubmit={search}>
              <Field label={`Search ${title.toLowerCase()}`}>
                <input
                  name="q"
                  type="search"
                  maxLength={100}
                  placeholder="Name or identifier"
                />
              </Field>
              <Field label="Sort by">
                <select name="sort" defaultValue="name">
                  <option value="name">Name, A–Z</option>
                  <option value="name-desc">Name, Z–A</option>
                  <option value="recent">Recently created</option>
                </select>
              </Field>
              <button type="submit" className="ops-button-secondary">
                Search
              </button>
            </form>
          </div>

          {list.loading && <Notice>Loading catalogue…</Notice>}
          {list.error && <Notice kind="error">{list.error}</Notice>}
          {list.data && !list.data.items.length && (
            <div className="catalogue-empty">
              <h3>
                {query.q
                  ? "No matching records"
                  : `No ${title.toLowerCase()} yet`}
              </h3>
              <p className="ops-muted">
                {query.q
                  ? "Try a different name or identifier."
                  : allowWrite
                    ? `Use Add ${noun} to create the first record.`
                    : "New records will appear here when added."}
              </p>
            </div>
          )}

          {list.data && list.data.items.length > 0 && (
            <>
              <ul className="catalogue-results">
                {list.data.items.map((item) => (
                  <li
                    className="catalogue-result"
                    data-selected={selected === item.id}
                    key={item.id}
                  >
                    <div className="catalogue-result-copy">
                      <button
                        className="catalogue-result-name"
                        aria-controls={
                          selected ? "catalogue-editor" : undefined
                        }
                        aria-pressed={selected === item.id}
                        type="button"
                        onClick={() => open(item.id)}
                      >
                        {recordName(item)}
                      </button>
                      <p>{summarize?.(item) ?? item.slug}</p>
                    </div>
                    <CatalogueStatus record={item} />
                  </li>
                ))}
              </ul>
              <nav
                className="ops-pager catalogue-pagination"
                aria-label={`${title} pagination`}
              >
                <span className="ops-muted" aria-live="polite">
                  {query.offset + 1}–{query.offset + list.data.items.length}
                </span>
                <div className="ops-actions">
                  <button
                    className="ops-button-secondary"
                    type="button"
                    disabled={query.offset === 0}
                    onClick={() =>
                      setQuery({
                        ...query,
                        offset: Math.max(0, query.offset - 15),
                      })
                    }
                  >
                    Previous
                  </button>
                  <button
                    className="ops-button-secondary"
                    type="button"
                    disabled={list.data.nextOffset === null}
                    onClick={() => {
                      const offset = list.data?.nextOffset;
                      if (offset != null) setQuery({ ...query, offset });
                    }}
                  >
                    Next
                  </button>
                </div>
              </nav>
            </>
          )}
        </section>
        {selected && (
          <section
            aria-label={selected === "new" ? `New ${noun}` : `${noun} details`}
            id="catalogue-editor"
            tabIndex={-1}
            ref={editor}
            className="catalogue-editor"
          >
            <button
              className="catalogue-back"
              type="button"
              onClick={() => {
                setSelected(null);
                setNotice(false);
                requestAnimationFrame(() => browser.current?.focus());
              }}
            >
              <span aria-hidden="true">←</span> Back to {title.toLowerCase()}
            </button>
            {selected === "new" &&
              children({
                record: null,
                readonly: !allowWrite,
                onChange: changed,
              })}
            {detail.loading && <Notice>Loading record…</Notice>}
            {detail.error && <Notice kind="error">{detail.error}</Notice>}
            {detail.data && (
              <div key={detail.data.id}>
                {children({
                  record: detail.data,
                  readonly: !allowWrite,
                  onChange: changed,
                })}
              </div>
            )}
          </section>
        )}
      </div>
    </>
  );
}

export function RecordJumps({
  sections,
}: {
  sections: { id: string; label: string }[];
}) {
  return (
    <nav className="catalogue-jumps" aria-label="On this record">
      {sections.map(({ id, label }) => (
        <a href={`#${id}`} key={id}>
          {label}
        </a>
      ))}
    </nav>
  );
}

export type PickedRecord = { id: string; label: string };

export function RecordPicker({
  kind,
  label,
  value,
  onChange,
  required = false,
  omit,
}: {
  kind: CatalogueKind;
  label: string;
  value: PickedRecord | null;
  onChange: (value: PickedRecord | null) => void;
  required?: boolean;
  omit?: string[];
}) {
  const id = useId();
  const [search, setSearch] = useState("");
  const [query, setQuery] = useState("");
  const list = useResource<Paged<CatalogueRecord>>(
    catalogPath(kind, query, 0, "name", 25),
  );

  return (
    <div className="ops-picker">
      <div className="ops-picker-search">
        <Field label={`Find ${label.toLowerCase()}`}>
          <input
            type="search"
            maxLength={100}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                setQuery(search.trim());
              }
            }}
          />
        </Field>
        <button
          className="ops-button-secondary"
          type="button"
          onClick={() => setQuery(search.trim())}
          aria-label={`Search for ${label.toLowerCase()}`}
        >
          Find
        </button>
      </div>
      <Field label={label}>
        <select
          aria-describedby={id}
          value={value?.id ?? ""}
          required={required}
          onChange={(event) => {
            const match = list.data?.items.find(
              (item) => item.id === event.target.value,
            );
            onChange(match ? { id: match.id, label: recordName(match) } : null);
          }}
        >
          <option value="">Select a record</option>
          {value && !list.data?.items.some((item) => item.id === value.id) && (
            <option value={value.id}>{value.label}</option>
          )}
          {list.data?.items
            .filter((item) => item.id === value?.id || !omit?.includes(item.id))
            .map((item) => (
              <option key={item.id} value={item.id}>
                {recordName(item)} ({item.slug})
              </option>
            ))}
        </select>
      </Field>
      <p id={id} className="ops-field-hint" aria-live="polite">
        {list.loading
          ? "Searching…"
          : (list.error ??
            (list.data?.nextOffset != null
              ? "Search to find additional results."
              : list.data?.items.length
                ? ""
                : "No matching records."))}
      </p>
    </div>
  );
}

export function CreditPicker({
  credits,
  onChange,
}: {
  credits: PickedRecord[];
  onChange: (credits: PickedRecord[]) => void;
}) {
  const [additional, setAdditional] = useState<PickedRecord | null>(null);
  return (
    <fieldset className="ops-fieldset">
      <legend>Artist credits</legend>
      <RecordPicker
        kind="artists"
        label="Primary artist"
        value={credits[0] ?? null}
        required
        onChange={(artist) =>
          onChange(
            artist
              ? [
                  artist,
                  ...credits.slice(1).filter((entry) => entry.id !== artist.id),
                ]
              : [],
          )
        }
      />
      {credits.slice(1).length > 0 && (
        <ol className="ops-credit-list">
          {credits.slice(1).map((credit) => (
            <li key={credit.id}>
              <span>{credit.label}</span>
              <button
                type="button"
                className="ops-button-secondary"
                aria-label={`Remove ${credit.label} credit`}
                onClick={() =>
                  onChange(credits.filter((entry) => entry.id !== credit.id))
                }
              >
                Remove
              </button>
            </li>
          ))}
        </ol>
      )}
      {credits.length > 0 && (
        <RecordPicker
          kind="artists"
          label="Additional artist"
          value={additional}
          omit={credits.map((credit) => credit.id)}
          onChange={setAdditional}
        />
      )}
      {additional && (
        <button
          type="button"
          className="ops-button-secondary"
          onClick={() => {
            if (!credits.some((credit) => credit.id === additional.id))
              onChange([...credits, additional]);
            setAdditional(null);
          }}
        >
          Add credit
        </button>
      )}
    </fieldset>
  );
}

export function ArtworkField({
  value,
}: {
  value?: "fictional-placeholder" | null | undefined;
}) {
  const [reference, setReference] = useState(value ?? "");
  return (
    <div className="ops-artwork-field">
      {reference && (
        <span
          role="img"
          aria-label="Fictional artwork placeholder"
          className="ops-artwork-placeholder"
        />
      )}
      <Field
        label="Artwork reference"
        hint="Use the bundled fictional placeholder for development records."
      >
        <select
          name="artworkRef"
          value={reference}
          onChange={(event) => setReference(event.target.value)}
        >
          <option value="">No artwork</option>
          <option value="fictional-placeholder">
            Bundled fictional placeholder
          </option>
        </select>
      </Field>
    </div>
  );
}

export function SlugField() {
  return (
    <Field label="Identifier" hint="Lowercase letters, numbers, and hyphens.">
      <input
        name="slug"
        required
        pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
        maxLength={100}
      />
    </Field>
  );
}

export function value(form: FormData, field: string) {
  return String(form.get(field) ?? "").trim();
}
