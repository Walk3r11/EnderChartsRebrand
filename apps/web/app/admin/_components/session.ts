import { headers } from "next/headers";
import type { AdminUser } from "./client";

type Session =
  | { state: "operator"; user: AdminUser }
  | { state: "guest" | "forbidden" | "unavailable" };

export async function operatorSession(): Promise<Session> {
  const cookie = (await headers()).get("cookie");
  if (!cookie) return { state: "guest" };

  const development =
    process.env.APP_ENV === "local" ||
    process.env.APP_ENV === "test" ||
    (process.env.APP_ENV === undefined &&
      process.env.NODE_ENV === "development");
  const configured =
    process.env.API_INTERNAL_ORIGIN ??
    (development ? "http://127.0.0.1:3001" : undefined);
  if (!configured) return { state: "unavailable" };

  try {
    const url = new URL(configured);
    if (
      url.origin !== configured ||
      !["http:", "https:"].includes(url.protocol)
    ) {
      return { state: "unavailable" };
    }
    const response = await fetch(new URL("/api/v1/me", url), {
      headers: { cookie },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (response.status === 401) return { state: "guest" };
    if (response.status === 403) return { state: "forbidden" };
    if (!response.ok) return { state: "unavailable" };
    const user = (await response.json()) as AdminUser;
    if (
      !Array.isArray(user.permissions) ||
      !user.permissions.includes("catalog.read")
    )
      return { state: "forbidden" };
    return { state: "operator", user };
  } catch {
    return { state: "unavailable" };
  }
}
