import { isIP } from "node:net";
import process from "node:process";

type Environment = Readonly<Record<string, string | undefined>>;

export function indexableOrigin(env: Environment = process.env) {
  if (
    env.APP_ENV !== "production" ||
    env.ENDERCHARTS_INDEXABLE !== "1" ||
    env.ENDERCHARTS_FIXTURES === "1"
  )
    return null;
  const value = env.AUTH_PUBLIC_ORIGIN;
  try {
    const url = new URL(value ?? "");
    if (
      url.protocol === "https:" &&
      url.origin === value &&
      !url.port &&
      !url.hostname.endsWith(".") &&
      !isIP(url.hostname.replace(/^\[|\]$/g, "")) &&
      url.hostname.includes(".") &&
      !/\.(?:test|local|internal|invalid|example)$/.test(url.hostname)
    )
      return url;
  } catch {
    return null;
  }
  return null;
}

export function publicationCanonical(path: string) {
  const origin = indexableOrigin();
  if (!origin || !/^\/(?:[a-zA-Z0-9/-]*)$/.test(path) || path.startsWith("//"))
    return {};
  return { alternates: { canonical: new URL(path, origin) } };
}
