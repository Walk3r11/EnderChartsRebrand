"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api, errorMessage } from "./client";
import { Field, Notice, Panel, Status, useResource } from "./ui";
import "./artwork.css";

type ArtworkKind = "artist" | "track" | "release" | "release-family";
type Slot = "photo" | "banner" | "cover";
type Dimensions = { width: number; height: number };
type ArtworkAsset = Dimensions & {
  id: string;
  status: "staged" | "active" | "retired";
  source: string;
  rightsRef: string | null;
  createdAt: string;
};
type ArtworkListing = {
  items: ArtworkAsset[];
  references: { id: string; platform: string; url: string }[];
  maxUploadBytes: number;
};

const endpoint = "/api/v1/admin/artwork";
const dateFormat = new Intl.DateTimeFormat("en", {
  dateStyle: "medium",
  timeZone: "UTC",
});
const status = {
  staged: "Awaiting approval",
  active: "Approved",
  retired: "Removed",
};

function cropAt(
  { width, height }: Dimensions,
  ratio: number,
  magnification: number,
  horizontal: number,
  vertical: number,
) {
  const w = Math.min(1, (height * ratio) / width) / magnification;
  const h = Math.min(1, width / (height * ratio)) / magnification;
  return { x: (1 - w) * horizontal, y: (1 - h) * vertical, w, h };
}

function cropParameter(value: number) {
  return (Math.floor(value * 1e6) / 1e6).toString();
}

function allowedReference(value: string) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch {
    return false;
  }
}

function ArtworkUpload({
  label,
  ratio,
  maximum,
  pending,
  upload,
}: {
  label: string;
  ratio: number;
  maximum: number;
  pending: boolean;
  upload: (file: File, crop: ReturnType<typeof cropAt>) => Promise<boolean>;
}) {
  const [inputVersion, setInputVersion] = useState(0);
  const [draft, setDraft] = useState<{ file: File; url: string } | null>(null);
  const [dimensions, setDimensions] = useState<Dimensions | null>(null);
  const [zoom, setZoom] = useState(100);
  const [left, setLeft] = useState(50);
  const [top, setTop] = useState(50);
  const [problem, setProblem] = useState("");
  const crop = dimensions
    ? cropAt(dimensions, ratio, zoom / 100, left / 100, top / 100)
    : null;

  useEffect(() => {
    return () => {
      if (draft) URL.revokeObjectURL(draft.url);
    };
  }, [draft]);

  function select(file: File | null | undefined) {
    setDimensions(null);
    setZoom(100);
    setLeft(50);
    setTop(50);
    setProblem("");
    if (!file || file.size === 0 || file.size > maximum) {
      setDraft(null);
      if (file) setProblem("Choose an image within the upload size limit.");
      return;
    }
    setDraft({ file, url: URL.createObjectURL(file) });
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || !crop || pending) return;
    if (await upload(draft.file, crop)) {
      select(null);
      setInputVersion((current) => current + 1);
    }
  }

  const frame =
    crop && dimensions
      ? {
          width: `${100 / crop.w}%`,
          height: `${100 / crop.h}%`,
          left: `${(-100 * crop.x) / crop.w}%`,
          top: `${(-100 * crop.y) / crop.h}%`,
        }
      : undefined;

  return (
    <form className="ops-form media-upload" onSubmit={send} aria-busy={pending}>
      <Field
        label={`Choose ${label.toLowerCase()}`}
        hint={`JPEG, PNG or WebP. Maximum ${new Intl.NumberFormat("en", {
          maximumFractionDigits: 1,
        }).format(maximum / 1024 / 1024)} MiB.`}
      >
        <input
          key={inputVersion}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={pending}
          onChange={(event) => select(event.currentTarget.files?.[0])}
        />
      </Field>
      {problem && <Notice kind="error">{problem}</Notice>}
      {draft && (
        <div className="media-crop">
          <div className="media-crop-frame" style={{ aspectRatio: ratio }}>
            {/* eslint-disable-next-line @next/next/no-img-element -- Local blob preview cannot use an external image loader. */}
            <img
              key={draft.url}
              src={draft.url}
              alt={`${label} crop preview`}
              style={frame}
              onLoad={(event) => {
                const image = event.currentTarget;
                setDimensions({
                  width: image.naturalWidth,
                  height: image.naturalHeight,
                });
              }}
              onError={() => {
                setDimensions(null);
                setProblem("This file could not be previewed as an image.");
              }}
            />
          </div>
          {crop && (
            <div className="media-crop-controls">
              <Field label={`Zoom ${zoom}%`}>
                <input
                  aria-label="Crop zoom"
                  type="range"
                  min={100}
                  max={300}
                  value={zoom}
                  disabled={pending}
                  onChange={(event) =>
                    setZoom(event.currentTarget.valueAsNumber)
                  }
                />
              </Field>
              <Field label="Horizontal position">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={left}
                  disabled={pending || crop.w === 1}
                  onChange={(event) =>
                    setLeft(event.currentTarget.valueAsNumber)
                  }
                />
              </Field>
              <Field label="Vertical position">
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={top}
                  disabled={pending || crop.h === 1}
                  onChange={(event) =>
                    setTop(event.currentTarget.valueAsNumber)
                  }
                />
              </Field>
            </div>
          )}
        </div>
      )}
      <div className="ops-actions">
        <button
          className="ops-button"
          type="submit"
          disabled={pending || !draft || !crop}
        >
          {pending ? "Working…" : "Upload for approval"}
        </button>
      </div>
    </form>
  );
}

function ArtworkHistory({
  assets,
  label,
  writable,
  pending,
  run,
}: {
  assets: ArtworkAsset[];
  label: string;
  writable: boolean;
  pending: boolean;
  run: (operation: () => Promise<unknown>, success: string) => Promise<boolean>;
}) {
  const [remove, setRemove] = useState("");
  return (
    <ul className="media-history">
      {assets.map((asset) => (
        <li key={asset.id}>
          {asset.status !== "retired" && (
            // eslint-disable-next-line @next/next/no-img-element -- The private preview is already a sized Sharp variant.
            <img
              className="media-saved-preview"
              src={`${endpoint}/${asset.id}/preview/320/webp`}
              alt={`${status[asset.status]} ${label.toLowerCase()} preview`}
              loading="lazy"
              decoding="async"
            />
          )}
          <div className="media-history-details">
            <div className="ops-actions">
              <Status
                tone={
                  asset.status === "active"
                    ? "good"
                    : asset.status === "staged"
                      ? "warning"
                      : "neutral"
                }
              >
                {status[asset.status]}
              </Status>
              <span className="ops-muted">
                {asset.width} × {asset.height} ·{" "}
                {dateFormat.format(new Date(asset.createdAt))}
              </span>
            </div>
            <p className="ops-muted">
              {asset.source === "upload" ? "Operator upload" : asset.source}
              {asset.rightsRef && ` · ${asset.rightsRef}`}
            </p>
            {writable && asset.status === "staged" && (
              <form
                className="ops-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  void run(
                    () =>
                      api(`${endpoint}/${asset.id}/approve`, {
                        method: "POST",
                        body: {
                          rightsRef: String(form.get("rightsRef") ?? "").trim(),
                          confirmed: true,
                        },
                      }),
                    `${label} approved.`,
                  );
                }}
              >
                <Field label="Display rights reference">
                  <input
                    name="rightsRef"
                    required
                    maxLength={250}
                    disabled={pending}
                  />
                </Field>
                <label className="ops-check">
                  <input type="checkbox" required disabled={pending} />
                  Confirm permission for public display and resizing
                </label>
                <div className="ops-actions">
                  <button className="ops-button-secondary" disabled={pending}>
                    Approve artwork
                  </button>
                </div>
              </form>
            )}
            {writable && asset.status !== "retired" && (
              <div className="ops-actions">
                {remove === asset.id ? (
                  <>
                    <button
                      className="ops-button-danger"
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        void run(
                          () =>
                            api(`${endpoint}/${asset.id}`, {
                              method: "DELETE",
                              body: { confirmed: true },
                            }),
                          `${label} removed.`,
                        ).then((ok) => {
                          if (ok) setRemove("");
                        })
                      }
                    >
                      Confirm removal
                    </button>
                    <button
                      className="ops-button-secondary"
                      type="button"
                      disabled={pending}
                      onClick={() => setRemove("")}
                    >
                      Cancel
                    </button>
                  </>
                ) : (
                  <button
                    className="ops-button-secondary"
                    type="button"
                    disabled={pending}
                    onClick={() => setRemove(asset.id)}
                  >
                    {asset.status === "staged"
                      ? "Discard pending artwork"
                      : "Remove artwork"}
                  </button>
                )}
              </div>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

function ArtworkSlot({
  kind,
  id,
  slot,
  label,
  writable,
}: {
  kind: ArtworkKind;
  id: string;
  slot: Slot;
  label: string;
  writable: boolean;
}) {
  const [open, setOpen] = useState(false);
  const query = new URLSearchParams({ kind, id, slot });
  const { data, error, loading, reload } = useResource<ArtworkListing>(
    open ? `${endpoint}?${query}` : null,
  );
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const [notice, setNotice] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);

  async function run(operation: () => Promise<unknown>, success: string) {
    if (pending) return false;
    setPending(true);
    setProblem("");
    setNotice("");
    try {
      await operation();
      reload();
      setNotice(success);
      return true;
    } catch (incident) {
      setProblem(errorMessage(incident));
      return false;
    } finally {
      setPending(false);
    }
  }

  const references = data?.references.filter(({ url }) =>
    allowedReference(url),
  );
  const active = data?.items.some(({ status }) => status === "active");
  return (
    <details
      className="media-slot"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{label}</summary>
      {open && (
        <div className="media-content">
          {loading && !data && <Notice>Loading artwork…</Notice>}
          {error && <Notice kind="error">{error}</Notice>}
          {problem && <Notice kind="error">{problem}</Notice>}
          {notice && <Notice kind="success">{notice}</Notice>}
          {data && (
            <>
              {data.items.length ? (
                <ArtworkHistory
                  assets={data.items}
                  label={label}
                  writable={writable}
                  pending={pending}
                  run={run}
                />
              ) : (
                <p className="ops-muted">No artwork uploaded.</p>
              )}
              {!!references?.length && (
                <details>
                  <summary>Discovered references</summary>
                  <ul className="ops-sublist">
                    {references.map(({ id, url, platform }) => (
                      <li key={id}>
                        <a href={url} rel="noreferrer">
                          {platform} reference <span aria-hidden="true">↗</span>
                        </a>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {writable && (
                <details
                  className="media-add"
                  open={uploadOpen}
                  onToggle={(event) => setUploadOpen(event.currentTarget.open)}
                >
                  <summary>
                    {active ? "Upload replacement" : "Add artwork"}
                  </summary>
                  {uploadOpen && (
                    <ArtworkUpload
                      label={label}
                      ratio={slot === "banner" ? 3 : 1}
                      maximum={data.maxUploadBytes}
                      pending={pending}
                      upload={async (file, crop) => {
                        for (const [key, value] of Object.entries(crop)) {
                          query.set(key, cropParameter(value));
                        }
                        const ok = await run(
                          () =>
                            api(`${endpoint}/uploads?${query}`, {
                              method: "POST",
                              rawBody: file,
                            }),
                          `${label} uploaded for approval.`,
                        );
                        if (ok) setUploadOpen(false);
                        return ok;
                      }}
                    />
                  )}
                </details>
              )}
            </>
          )}
        </div>
      )}
    </details>
  );
}

export function ArtworkPanel({
  kind,
  id,
  writable,
}: {
  kind: ArtworkKind;
  id: string;
  writable: boolean;
}) {
  return (
    <Panel title="Artwork" className="media-panel">
      {kind === "artist" ? (
        <>
          <ArtworkSlot
            kind={kind}
            id={id}
            writable={writable}
            slot="photo"
            label="Profile photograph"
          />
          <ArtworkSlot
            kind={kind}
            id={id}
            writable={writable}
            slot="banner"
            label="Profile banner"
          />
        </>
      ) : (
        <ArtworkSlot
          kind={kind}
          id={id}
          writable={writable}
          slot="cover"
          label="Cover artwork"
        />
      )}
    </Panel>
  );
}
