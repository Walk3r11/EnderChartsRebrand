"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const destinations = [
  { href: "/charts/ender-hot-100", title: "Ender Hot 100" },
  { href: "/charts/ender-200", title: "Ender 200" },
  { href: "/archive", title: "Archive" },
  { href: "/search", title: "Search" },
  { href: "/methodology", title: "Methodology" },
];

export function PublicationNavigation() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main navigation">
      {destinations.map(({ href, title }) => (
        <Link
          key={href}
          href={href}
          prefetch={false}
          aria-current={
            pathname === href
              ? "page"
              : pathname.startsWith(href + "/")
                ? "location"
                : undefined
          }
        >
          {title}
        </Link>
      ))}
    </nav>
  );
}
