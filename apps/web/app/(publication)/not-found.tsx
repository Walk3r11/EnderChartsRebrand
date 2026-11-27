import { PublicationState } from "./_components/publication";

export default function PublicationNotFound() {
  return (
    <article className="ec-chart-page">
      <h1>Page unavailable</h1>
      <PublicationState
        title="We couldn’t find that page"
        href="/archive"
        action="Browse the chart archive"
      >
        <p>Check the address or open an edition from the archive.</p>
      </PublicationState>
    </article>
  );
}
