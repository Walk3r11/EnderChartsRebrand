import Link from "next/link";
import { Fragment, type ReactNode } from "react";

type Credit = { id: string; displayName: string };

export function ArtistCredits({ artists }: { artists: readonly Credit[] }) {
  if (!artists.length) return null;
  return (
    <span className="ec-credits">
      {artists.map(({ id, displayName }, index) => (
        <Fragment key={id}>
          {index > 0 && ", "}
          <Link href={`/artists/${id}`} prefetch={false}>
            {displayName}
          </Link>
        </Fragment>
      ))}
    </span>
  );
}

export function EditionStatus({
  status,
}: {
  status: "finalized" | "corrected";
}) {
  return (
    <span className="ec-status" data-corrected={status === "corrected"}>
      {status === "corrected" ? "Corrected" : "Finalized"}
    </span>
  );
}

export function PublicationState({
  title,
  children,
  href,
  action,
}: {
  title: string;
  children?: ReactNode;
  href?: string | undefined;
  action?: string | undefined;
}) {
  return (
    <section className="ec-state">
      <h2>{title}</h2>
      {children}
      {href && action && (
        <Link href={href} className="ec-text-link" prefetch={false}>
          {action} <span aria-hidden="true">↗</span>
        </Link>
      )}
    </section>
  );
}
