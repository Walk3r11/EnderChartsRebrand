import { EditorialCard } from "@endercharts/ui";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-6xl px-5 py-12 sm:px-10 sm:py-20">
      <header className="border-b border-rule pb-10 sm:pb-14">
        <h1 className="text-[clamp(2.6rem,10.5vw,7.75rem)] leading-none font-black tracking-[-0.07em]">
          EnderCharts
        </h1>
        <p className="mt-5 max-w-xl text-lg text-muted sm:text-2xl">
          Daily music charts for the Ender community.
        </p>
      </header>

      <div className="mt-7 grid gap-4 sm:grid-cols-2">
        <EditorialCard headingId="ender-hot-100" title="Ender Hot 100">
          Songs ranked by verified daily streams.
        </EditorialCard>
        <EditorialCard headingId="ender-200" title="Ender 200">
          Albums and EPs ranked by verified daily streams.
        </EditorialCard>
      </div>

      <p className="mt-7 text-sm text-muted">No charts published yet.</p>
    </main>
  );
}
