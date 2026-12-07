"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { AdminUser } from "./client";
import { SignOut } from "./sign-out";
import { StepUpDialog } from "./staff-code";
import { AdminProvider } from "./ui";

type Destination = { href: string; label: string; permission?: string };
const areas: { label: string; destinations: Destination[] }[] = [
  {
    label: "Overview",
    destinations: [{ href: "/admin", label: "Overview" }],
  },
  {
    label: "Catalogue",
    destinations: [
      { href: "/admin/artists", label: "Artists" },
      { href: "/admin/tracks", label: "Songs" },
      { href: "/admin/releases", label: "Releases" },
      { href: "/admin/releases/families", label: "Release families" },
    ],
  },
  {
    label: "Streaming data",
    destinations: [
      {
        href: "/admin/intake",
        label: "Manual intake",
        permission: "observations.read",
      },
      {
        href: "/admin/imports",
        label: "CSV imports",
        permission: "observations.read",
      },
      {
        href: "/admin/collection",
        label: "Collection & jobs",
        permission: "collection.read",
      },
    ],
  },
  {
    label: "Charts & review",
    destinations: [
      { href: "/admin/charts", label: "Charts", permission: "charts.preview" },
      {
        href: "/admin/anomalies",
        label: "Anomalies",
        permission: "anomalies.read",
      },
    ],
  },
  {
    label: "Access",
    destinations: [
      {
        href: "/admin/users",
        label: "Users & access",
        permission: "users.read",
      },
    ],
  },
];

function contains(path: string, href: string) {
  return path === href || (href !== "/admin" && path.startsWith(href + "/"));
}

function Account({ user }: { user: AdminUser }) {
  const staffRole = ["super_administrator", "administrator", "moderator"].find(
    (role) => user.roles.includes(role),
  );
  return (
    <details className="ops-account">
      <summary aria-label={`Account for ${user.name}`}>
        <span className="ops-initial" aria-hidden="true">
          {user.name.trim().slice(0, 1).toUpperCase() || "O"}
        </span>
        <span className="ops-account-name">{user.name}</span>
      </summary>
      <div className="ops-account-popup">
        <p>
          <strong>{user.name}</strong>
          <span>{staffRole?.replaceAll("_", " ")}</span>
        </p>
        <Link href="/admin/security">Account security</Link>
        <Link href="/">Public site</Link>
        <SignOut />
      </div>
    </details>
  );
}

export function AdminShell({
  user,
  children,
}: {
  user: AdminUser;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [openPath, setOpenPath] = useState<string | null>(null);
  const menuOpen = openPath === pathname;
  const visibleAreas = areas.flatMap((area) => {
    const destinations = area.destinations.filter(
      ({ permission }) => !permission || user.permissions.includes(permission),
    );
    const first = destinations[0];
    return first ? [{ ...area, href: first.href, destinations }] : [];
  });
  const activeArea = visibleAreas.find(({ destinations }) =>
    destinations.some(({ href }) => contains(pathname, href)),
  );
  const activeDestination =
    activeArea?.destinations.find(({ href }) => href === pathname) ??
    activeArea?.destinations.find(({ href }) => contains(pathname, href));

  return (
    <AdminProvider user={user}>
      <div className="ops-shell">
        <a className="ops-skip" href="#admin-main">
          Skip to main content
        </a>
        <header className="ops-masthead">
          <div className="ops-masthead-inner ops-frame">
            <Link
              href="/admin"
              className="ops-brand"
              onClick={() => setOpenPath(null)}
            >
              <span className="ops-brand-mark" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              EnderCharts
            </Link>
            <nav className="ops-primary" aria-label="Administration">
              {visibleAreas.map(({ href, label }) => (
                <Link
                  href={href}
                  key={href}
                  aria-current={
                    activeArea?.label === label ? "location" : undefined
                  }
                >
                  {label}
                </Link>
              ))}
            </nav>
            <div className="ops-desktop-account">
              <Account user={user} />
            </div>
            <button
              type="button"
              className="ops-menu-button"
              aria-expanded={menuOpen}
              aria-controls="ops-mobile-menu"
              onClick={() => setOpenPath(menuOpen ? null : pathname)}
            >
              {menuOpen ? "Close menu" : "Menu"}
            </button>
          </div>
          <div
            id="ops-mobile-menu"
            className="ops-mobile-menu"
            hidden={!menuOpen}
          >
            <nav aria-label="Administration">
              {visibleAreas.map(({ href, label, destinations }) => (
                <div key={href}>
                  {destinations.length > 1 && <p>{label}</p>}
                  {destinations.map((destination) => (
                    <Link
                      href={destination.href}
                      key={destination.href}
                      aria-current={
                        activeDestination?.href === destination.href
                          ? "page"
                          : undefined
                      }
                      onClick={() => setOpenPath(null)}
                    >
                      {destination.label}
                    </Link>
                  ))}
                </div>
              ))}
            </nav>
            <div className="ops-mobile-account">
              <span>{user.name}</span>
              <Link href="/admin/security" onClick={() => setOpenPath(null)}>
                Account security
              </Link>
              <Link href="/">Public site</Link>
              <SignOut />
            </div>
          </div>
        </header>
        {activeArea && activeArea.destinations.length > 1 && (
          <div className="ops-subnav">
            <nav className="ops-frame" aria-label={activeArea.label}>
              {activeArea.destinations.map(({ href, label }) => (
                <Link
                  href={href}
                  key={href}
                  aria-current={
                    activeDestination?.href === href ? "page" : undefined
                  }
                >
                  {label}
                </Link>
              ))}
            </nav>
          </div>
        )}
        <StepUpDialog />
        <main className="ops-main ops-frame" id="admin-main" tabIndex={-1}>
          {children}
        </main>
      </div>
    </AdminProvider>
  );
}
