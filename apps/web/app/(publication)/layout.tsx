import Link from "next/link";
import type { ReactNode } from "react";
import { isFixturePreview } from "../../lib/public-api";
import { indexableOrigin } from "../../lib/site-indexing";
import { PublicationNavigation } from "./_components/navigation";
import "./publication.css";

export const dynamic = "force-dynamic";

export function generateMetadata() {
  const index = Boolean(indexableOrigin());
  return { robots: { index, follow: index } };
}

export default function PublicationLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div className="ec-publication">
      <a className="ec-skip" href="#publication-main">
        Skip to content
      </a>
      {isFixturePreview() && (
        <p className="ec-fixture">Fictional chart preview</p>
      )}
      <header className="ec-masthead">
        <div className="ec-frame ec-masthead-inner">
          <Link href="/" className="ec-wordmark" prefetch={false}>
            EnderCharts<span aria-hidden="true">.</span>
          </Link>
          <PublicationNavigation />
        </div>
      </header>
      <main id="publication-main" className="ec-frame" tabIndex={-1}>
        {children}
      </main>
      <footer className="ec-footer">
        <div className="ec-frame ec-footer-inner">
          <Link href="/" className="ec-wordmark" prefetch={false}>
            EnderCharts<span aria-hidden="true">.</span>
          </Link>
          <p>Daily music charts for the Ender community.</p>
          <Link href="/methodology">How the charts work</Link>
        </div>
      </footer>
    </div>
  );
}
