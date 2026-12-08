import { publicationCanonical } from "../../../lib/site-indexing";
import type { Metadata } from "next";
import Link from "next/link";
import "./methodology.css";

export function generateMetadata(): Metadata {
  return {
    title: "Methodology",
    description:
      "How EnderCharts verifies streams, ranks music and corrects daily chart editions.",
    ...publicationCanonical("/methodology"),
  };
}

const sections = [
  ["chart-day", "Chart day"],
  ["verified-streams", "Verified streams"],
  ["eligibility", "Eligibility"],
  ["ranking", "Ranking and ties"],
  ["coverage", "Coverage and corrections"],
] as const;

export default function MethodologyPage() {
  return (
    <article className="ec-method">
      <header>
        <h1>Methodology</h1>
        <p>
          How EnderCharts collects verified daily streams and turns them into
          the Ender Hot 100 and Ender 200.
        </p>
      </header>
      <div className="ec-method-layout">
        <nav aria-label="On this page">
          <ul>
            {sections.map(([id, title]) => (
              <li key={id}>
                <a href={`#${id}`}>{title}</a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="ec-method-copy">
          <section id="chart-day">
            <h2>Chart day</h2>
            <p>
              A chart date is the day on which the tracking period opens. The
              initial approved policy runs from midnight UTC to midnight UTC the
              next day. The closing count is collected within the following
              30-minute window, subject to the evidence and approval rules for
              the source.
            </p>
            <p>
              Observations preserve the actual observation time and the
              effective time the source covers. A policy change has its own
              version and can require a new baseline.
            </p>
          </section>
          <section id="verified-streams">
            <h2>Verified streams</h2>
            <p>
              Spotify and SoundCloud are measured separately. The first valid
              cumulative observation establishes a baseline. For two comparable
              observations on adjacent chart dates, the daily gain is the
              closing cumulative count minus the opening count.
            </p>
            <p>
              Equal valid counts produce zero streams. Missing or incompatible
              observations leave the interval unavailable. Counter decreases
              enter review. Multi-day gaps remain visible in the history.
            </p>
          </section>
          <section id="eligibility">
            <h2>Eligibility</h2>
            <p>
              The Hot 100 ranks up to 100 eligible canonical songs with positive
              verified daily gains. A track can qualify on one enrolled
              platform. If two platforms are enrolled, both must contribute
              verified measurements for a complete combined total. Each stream
              carries equal weight.
            </p>
            <p>
              The Ender 200 ranks up to 200 eligible album and EP families. A
              family adds the daily gains of distinct eligible tracks assigned
              to it for that date. Standard, deluxe and reissued editions of one
              underlying release share a family. An effective-dated attribution
              assigns a track to one primary eligible family per date.
            </p>
          </section>
          <section id="ranking">
            <h2>Ranking and ties</h2>
            <ol>
              <li>Higher combined verified daily streams.</li>
              <li>
                Better position in the latest earlier authoritative edition. An
                earlier position takes precedence over an absent position.
              </li>
              <li>
                Higher comparable verified gains over the preceding seven
                calendar dates. A complete series takes precedence over an
                unavailable series.
              </li>
              <li>Immutable chart subject ID in ascending byte order.</li>
            </ol>
            <p>
              Movement compares with the latest earlier authoritative edition. A
              debut is a subject’s first ranked appearance. A re-entry follows
              an earlier appearance and an absence from the latest prior
              authoritative edition.
            </p>
          </section>
          <section id="coverage">
            <h2>Coverage and corrections</h2>
            <p>
              Finalization requires complete expected coverage, cleared data
              rights, and resolution of blocking anomalies. Coverage counts
              expected and verified recordings, tracks and, where applicable,
              release families. Intentional baseline transitions follow the
              effective-dated roster policy.
            </p>
            <p>
              When accepted evidence changes, affected dates are recalculated
              and reviewed before the new revisions replace the public editions.
              The chart and archive identify corrected editions and show the
              applicable methodology version.
            </p>
            <p>
              Streaming-history totals follow the displayed coverage. Values are
              shown as exact counts, with an accessible table beside the
              historical graph.
            </p>
          </section>
          <p className="ec-method-return">
            <Link href="/charts/ender-hot-100">Ender Hot 100</Link>
            <Link href="/charts/ender-200">Ender 200</Link>
            <Link href="/archive">Chart archive</Link>
          </p>
        </div>
      </div>
    </article>
  );
}
