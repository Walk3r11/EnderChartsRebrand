"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { AdminUser } from "./client";
import { SignOut } from "./sign-out";
import { AdminProvider } from "./ui";

type NavigationLink = {
  href: string;
  label: string;
  icon: string;
  permission?: string;
};

const sections: { title: string; links: NavigationLink[] }[] = [
  {
    title: "Workspace",
    links: [{ href: "/admin", label: "Overview", icon: "overview" }],
  },
  {
    title: "Catalogue",
    links: [
      { href: "/admin/artists", label: "Artists", icon: "person" },
      { href: "/admin/tracks", label: "Songs", icon: "song" },
      { href: "/admin/releases", label: "Releases", icon: "disc" },
    ],
  },
  {
    title: "Operations",
    links: [
      { href: "/admin/intake", label: "Manual intake", icon: "intake" },
      { href: "/admin/imports", label: "CSV imports", icon: "import" },
      { href: "/admin/charts", label: "Charts", icon: "chart" },
      { href: "/admin/anomalies", label: "Anomalies", icon: "alert" },
      {
        href: "/admin/users",
        label: "Users & access",
        icon: "lock",
        permission: "users.read",
      },
    ],
  },
];

const icons: Record<string, string> = {
  overview: "M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v6H3zM14 15h7v6h-7z",
  person:
    "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2",
  song: "M9 18V6l11-3v13M9 18a3 2 0 1 1-3-2c2 0 3 1 3 2ZM20 16a3 2 0 1 1-3-2c2 0 3 1 3 2Z",
  disc: "M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-7a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM6 12a6 6 0 0 1 6-6",
  intake: "M4 4h16v16H4zM12 8v8m-4-4h8",
  import: "M4 15v5h16v-5M12 3v13m-5-5 5 5 5-5",
  chart: "M4 20h16M6 16V9m6 7V4m6 12v-5",
  alert: "m12 3 10 18H2L12 3Zm0 6v5m0 3v.1",
  lock: "M6 11h12v10H6zM9 11V8a3 3 0 0 1 6 0v3",
};

export function AdminShell({
  user,
  children,
}: {
  user: AdminUser;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [menu, setMenu] = useState(false);
  const selected = sections
    .flatMap(({ links }) => [...links])
    .find(
      ({ href }) =>
        pathname === href ||
        (href !== "/admin" && pathname.startsWith(`${href}/`)),
    );

  return (
    <AdminProvider user={user}>
      <div className="ops-shell">
        <a className="ops-skip" href="#admin-main">
          Skip to main content
        </a>
        <aside className="ops-sidebar" data-open={menu}>
          <div className="ops-sidebar-top">
            <Link
              href="/admin"
              className="ops-brand"
              onClick={() => setMenu(false)}
            >
              <span className="ops-brand-mark" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span>EnderCharts</span>
            </Link>
            <button
              className="ops-menu-button"
              type="button"
              aria-expanded={menu}
              aria-controls="ops-sidebar-content"
              onClick={() => setMenu(!menu)}
            >
              {menu ? "Close menu" : "Menu"}
            </button>
          </div>
          <div className="ops-sidebar-content" id="ops-sidebar-content">
            <nav aria-label="Administration">
              {sections.map(({ title, links }) => (
                <div className="ops-nav-group" key={title}>
                  <p>{title}</p>
                  {links
                    .filter(
                      (link) =>
                        !link.permission ||
                        user.permissions.includes(link.permission),
                    )
                    .map(({ href, label, icon }) => (
                      <Link
                        href={href}
                        aria-current={
                          selected?.href === href ? "page" : undefined
                        }
                        key={href}
                        onClick={() => setMenu(false)}
                      >
                        <svg
                          aria-hidden="true"
                          viewBox="0 0 24 24"
                          width="18"
                          height="18"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.6"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d={icons[icon]} />
                        </svg>
                        {label}
                      </Link>
                    ))}
                </div>
              ))}
            </nav>
            <div className="ops-sidebar-bottom">
              <div className="ops-sidebar-person" aria-label={user.email}>
                <span className="ops-initial" aria-hidden="true">
                  {user.name.trim().slice(0, 1).toUpperCase() || "O"}
                </span>
                <div>
                  <strong>{user.name}</strong>
                  <span>
                    {user.roles
                      .filter((role) => role !== "user")
                      .map((role) => role.replaceAll("_", " "))
                      .join(", ")}
                  </span>
                </div>
              </div>
              <div className="ops-sidebar-actions">
                <Link href="/">Public site</Link>
                <SignOut />
              </div>
            </div>
          </div>
        </aside>
        <div className="ops-workspace">
          <div className="ops-topbar">
            <nav aria-label="Breadcrumb">
              {selected?.href === "/admin" ? (
                <span>Administration</span>
              ) : (
                <>
                  <Link href="/admin">Administration</Link>
                  <span aria-hidden="true">/</span>
                  <span aria-current="page">
                    {selected?.label ?? "Workspace"}
                  </span>
                </>
              )}
            </nav>
          </div>
          <main className="ops-main" id="admin-main" tabIndex={-1}>
            {children}
          </main>
        </div>
      </div>
    </AdminProvider>
  );
}
