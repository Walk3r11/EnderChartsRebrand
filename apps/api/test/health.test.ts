import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createApi } from "../src/api.js";

describe("health routes", () => {
  let app: NestFastifyApplication | undefined;

  async function setup(dependencies: Parameters<typeof createApi>[0]) {
    app = await createApi(dependencies, false);
    await app.init();
    return app;
  }

  afterEach(async () => {
    await app?.close();
    app = undefined;
  });

  it("reports liveness without checking the database", async () => {
    const checkDatabase = vi.fn(async () => false);
    const api = await setup({ checkDatabase });
    const response = await api.inject({ method: "GET", url: "/health/live" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(checkDatabase).not.toHaveBeenCalled();
  });

  it("reports readiness after a successful database probe", async () => {
    const checkDatabase = vi.fn(async () => true);
    const api = await setup({ checkDatabase });
    const response = await api.inject({ method: "GET", url: "/health/ready" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: "ok" });
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(checkDatabase).toHaveBeenCalledTimes(1);
  });

  it("responds with an uncached, generic 503 when the database probe fails", async () => {
    const secret = "private connection detail";
    const checkDatabase = vi
      .fn<() => Promise<boolean>>()
      .mockRejectedValueOnce(new Error(secret))
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const api = await setup({ checkDatabase });

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const response = await api.inject({
        method: "GET",
        url: "/health/ready",
      });
      expect(response.statusCode).toBe(503);
      expect(response.headers["cache-control"]).toBe("no-store");
      expect(response.json()).toEqual({ status: "unavailable" });
      expect(response.body).not.toContain(secret);
    }

    const recovery = await api.inject({ method: "GET", url: "/health/ready" });
    expect(recovery.statusCode).toBe(200);
  });

  it("returns 503 even when a database probe has not settled", async () => {
    const checkDatabase = vi.fn(() => new Promise<boolean>(() => {}));
    const api = await setup({ checkDatabase, readinessTimeoutMs: 25 });

    const first = await api.inject({ method: "GET", url: "/health/ready" });
    const second = await api.inject({ method: "GET", url: "/health/ready" });
    expect(first.statusCode).toBe(503);
    expect(second.statusCode).toBe(503);
    expect(checkDatabase).toHaveBeenCalledTimes(1);
  });

  it("disconnects the database when the application closes", async () => {
    const closeDatabase = vi.fn(async () => {});
    const api = await setup({ checkDatabase: async () => true, closeDatabase });

    await api.close();
    app = undefined;

    expect(closeDatabase).toHaveBeenCalledTimes(1);
  });

  it("keeps metric labels bounded and excludes request contents", async () => {
    const api = await setup({ checkDatabase: async () => true });
    await api.inject({
      method: "GET",
      url: "/private-route-example?token=fixture-query",
      headers: { cookie: "session=fixture-cookie" },
    });
    const response = await api.inject({
      method: "GET",
      url: "/health/metrics",
    });
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.body).not.toMatch(
      /private-route-example|fixture-query|fixture-cookie/,
    );
    const [entry] = response.json().requests;
    expect(entry).toMatchObject({
      method: "GET",
      route: "unmatched",
      statusClass: 4,
      count: 1,
    });
    expect(
      entry.latencyBuckets.reduce(
        (total: number, bound: number) => total + bound,
        0,
      ),
    ).toBe(1);
  });
});
