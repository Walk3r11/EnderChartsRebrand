import Link from "next/link";

export default function ChartsIndex() {
  return (
    <>
      <header>
        <h1>Chart management</h1>
        <p>
          Review daily coverage, candidate editions, and historical revisions.
        </p>
      </header>
      <div className="ops-grid">
        <section className="ops-panel">
          <h2>Ender Hot 100</h2>
          <p>Canonical songs ranked by verified daily streams.</p>
          <Link className="ops-button" href="/admin/charts/ender-hot-100">
            Open Ender Hot 100
          </Link>
        </section>
        <section className="ops-panel">
          <h2>Ender 200</h2>
          <p>Albums and EPs ranked by attributed daily streams.</p>
          <Link className="ops-button" href="/admin/charts/ender-200">
            Open Ender 200
          </Link>
        </section>
      </div>
    </>
  );
}
