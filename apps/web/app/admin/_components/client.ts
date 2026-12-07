import { stepUpRequired } from "./staff-status";

export type AdminUser = {
  id: string;
  name: string;
  email: string;
  roles: string[];
  permissions: string[];
};

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const errors: Record<number, string> = {
  400: "Check the supplied values and try again.",
  401: "Sign in with a current operator session.",
  403: "Access denied. Check your permissions or sign in again to refresh your session.",
  404: "The requested record is unavailable.",
  409: "This conflicts with an existing record or a newer update. Refresh and review before trying again.",
  413: "The submission exceeds the allowed size.",
  422: "The operation failed its validation checks. Review the current inputs and coverage.",
  428: "Verify your identity, then repeat the action.",
  429: "Too many requests. Wait a minute before trying again.",
};

export async function api<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    rawBody?: Blob;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const response = await fetch(path, {
    method: options.method ?? "GET",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    ...(options.signal ? { signal: options.signal } : {}),
    ...(options.rawBody
      ? {
          headers: { "content-type": "application/octet-stream" },
          body: options.rawBody,
        }
      : options.body === undefined
        ? {}
        : {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(options.body),
          }),
  });
  if (!response.ok) {
    if (response.status === 428 && typeof window !== "undefined")
      window.dispatchEvent(new Event(stepUpRequired));
    throw new ApiError(
      response.status,
      errors[response.status] ??
        "The service is unavailable. Try again shortly.",
    );
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

export function errorMessage(error: unknown) {
  return error instanceof ApiError
    ? error.message
    : "The request could not be completed. Try again shortly.";
}
