"use client";

import Link from "next/link";

export default function PublicationError({ reset }: { reset: () => void }) {
  return (
    <section className="ec-state ec-error">
      <h1>Publication temporarily unavailable</h1>
      <p>The page could not be loaded. Try again or return to the homepage.</p>
      <div>
        <button type="button" className="ec-button" onClick={reset}>
          Try again
        </button>
        <Link href="/" className="ec-text-link">
          EnderCharts home
        </Link>
      </div>
    </section>
  );
}
