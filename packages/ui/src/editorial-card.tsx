import type { ReactNode } from "react";

type EditorialCardProps = {
  headingId: string;
  title: string;
  children: ReactNode;
};

export function EditorialCard({
  headingId,
  title,
  children,
}: EditorialCardProps) {
  return (
    <section
      aria-labelledby={headingId}
      className="border border-rule bg-white px-5 py-6 sm:px-7 sm:py-8"
    >
      <h2
        id={headingId}
        className="text-2xl font-bold tracking-tight sm:text-3xl"
      >
        {title}
      </h2>
      <p className="mt-2 text-muted">{children}</p>
    </section>
  );
}
