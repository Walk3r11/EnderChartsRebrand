export const roles = [
  "user",
  "artist",
  "moderator",
  "administrator",
  "super_administrator",
] as const;
export type Role = (typeof roles)[number];

const ownPermissions = ["account.self"] as const;
const artistPermissions = ["artists.edit.owned"] as const;
const moderatorPermissions = [
  "catalog.read",
  "observations.read",
  "collection.read",
  "anomalies.read",
] as const;
const administratorPermissions = [
  "catalog.write",
  "collection.manage",
  "observations.write",
  "observations.correct",
  "charts.generate",
  "charts.preview",
] as const;
const superAdministratorPermissions = [
  "users.read",
  "users.manage",
  "roles.manage",
  "sources.manage",
] as const;
export const explicitPermissions = [
  "charts.publish",
  "charts.correct",
] as const;
export type ExplicitPermission = (typeof explicitPermissions)[number];
export type Permission =
  | (typeof ownPermissions)[number]
  | (typeof artistPermissions)[number]
  | (typeof moderatorPermissions)[number]
  | (typeof administratorPermissions)[number]
  | (typeof superAdministratorPermissions)[number]
  | ExplicitPermission;

export type Principal = {
  id: string;
  email: string;
  name: string;
  sessionId: string;
  authenticatedAt: Date;
  staffProof?: string;
  roles: readonly Role[];
  permissions: readonly Permission[];
};

export const recentAuthenticationMs = 15 * 60_000;

export function isRole(value: string): value is Role {
  return roles.some((role) => role === value);
}

export function permissionsFor(
  userRoles: readonly Role[],
  grants: readonly string[],
): readonly Permission[] {
  const permissions = new Set<Permission>(ownPermissions);
  const staff = userRoles.includes("super_administrator");
  const administrator = staff || userRoles.includes("administrator");
  if (userRoles.includes("artist")) {
    for (const permission of artistPermissions) permissions.add(permission);
  }
  if (administrator || userRoles.includes("moderator")) {
    for (const permission of moderatorPermissions) permissions.add(permission);
  }
  if (administrator) {
    for (const permission of administratorPermissions)
      permissions.add(permission);
    for (const permission of explicitPermissions) {
      if (grants.includes(permission)) permissions.add(permission);
    }
  }
  if (staff) {
    for (const permission of superAdministratorPermissions)
      permissions.add(permission);
  }
  return [...permissions];
}

export function isRecentPrincipal(
  principal: Principal,
  now = Date.now(),
): boolean {
  const age = now - principal.authenticatedAt.valueOf();
  return age >= 0 && age <= recentAuthenticationMs;
}
