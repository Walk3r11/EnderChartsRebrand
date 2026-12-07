import { headers } from "next/headers";
import type { AdminUser } from "./client";
import { staffStatusPath, type StaffStatus } from "./staff-status";

type Session =
  | { state: "operator"; user: AdminUser }
  | { state: "challenge"; staff: StaffStatus }
  | { state: "guest" | "forbidden" | "unavailable" };

function internalOrigin() {
  const development =
    process.env.APP_ENV === "local" ||
    process.env.APP_ENV === "test" ||
    (process.env.APP_ENV === undefined &&
      process.env.NODE_ENV === "development");
  const configured =
    process.env.API_INTERNAL_ORIGIN ??
    (development ? "http://127.0.0.1:3001" : undefined);
  if (!configured) return null;
  const origin = new URL(configured);
  return origin.origin === configured &&
    ["http:", "https:"].includes(origin.protocol)
    ? origin
    : null;
}

export async function operatorSession(): Promise<Session> {
  const cookie = (await headers()).get("cookie");
  if (!cookie) return { state: "guest" };

  try {
    const origin = internalOrigin();
    if (!origin) return { state: "unavailable" };
    const get = (path: string) =>
      fetch(new URL(path, origin), {
        headers: { cookie },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(5_000),
      });

    // Staff without proof can inspect their challenge, while /me remains protected.
    const profile = await get("/api/v1/me");
    if (profile.status === 401 || profile.status === 403) {
      const status = await get(staffStatusPath);
      if (status.ok) {
        const staff = (await status.json()) as StaffStatus;
        if (staff.required && !staff.verified)
          return { state: "challenge", staff };
      } else if (status.status !== 401 && status.status !== 404) {
        return { state: "unavailable" };
      }
      return { state: profile.status === 401 ? "guest" : "forbidden" };
    }

    if (!profile.ok) return { state: "unavailable" };
    const user = (await profile.json()) as AdminUser;
    if (
      !Array.isArray(user.permissions) ||
      !user.permissions.includes("catalog.read")
    ) {
      return { state: "forbidden" };
    }
    return { state: "operator", user };
  } catch {
    return { state: "unavailable" };
  }
}
