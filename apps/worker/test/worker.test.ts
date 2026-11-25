import { once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { createHealthServer, createReadinessCheck } from "../src/health.js";
import { processSmokeJob, smokeJobName } from "../src/queue.js";

describe("worker smoke job", () => {
  it("returns a bounded response for the supported payload", async () => {
    await expect(
      processSmokeJob({ name: smokeJobName, data: { schemaVersion: 1 } }),
    ).resolves.toEqual({ status: "ok" });
  });

  it("rejects invalid or unexpected inputs with an unrecoverable error", async () => {
    for (const data of [
      null,
      { schemaVersion: 2 },
      { schemaVersion: 1, extra: true },
    ]) {
      await expect(
        processSmokeJob({ name: smokeJobName, data }),
      ).rejects.toMatchObject({
        name: "UnrecoverableError",
        message: "Unsupported worker job",
      });
    }
    await expect(
      processSmokeJob({ name: "other", data: { schemaVersion: 1 } }),
    ).rejects.toMatchObject({ name: "UnrecoverableError" });
  });
});

describe("worker health", () => {
  it("shares concurrent Redis probes and can reject a job processor that stopped mid-probe", async () => {
    let ready = true;
    let resolvePing: (response: string) => void = () => undefined;
    const ping = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolvePing = resolve;
        }),
    );
    const check = createReadinessCheck(() => ready, ping);
    const first = check();
    const second = check();
    expect(ping).toHaveBeenCalledTimes(1);

    ready = false;
    resolvePing("PONG");
    await expect(Promise.all([first, second, check()])).resolves.toEqual([
      false,
      false,
      false,
    ]);
    expect(ping).toHaveBeenCalledTimes(1);
  });

  it("reports liveness independently from readiness and hides Redis errors", async () => {
    const ping = vi
      .fn()
      .mockRejectedValueOnce(new Error("sensitive error"))
      .mockResolvedValue("PONG");
    const server = createHealthServer(
      () => true,
      createReadinessCheck(() => true, ping),
    );
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();

    try {
      if (!address || typeof address === "string")
        throw new Error("Expected a TCP listener");

      const origin = "http://127.0.0.1:" + address.port;
      const live = await fetch(origin + "/health/live");
      expect(live.status).toBe(200);
      await expect(live.json()).resolves.toEqual({ status: "ok" });
      expect(ping).not.toHaveBeenCalled();

      const unavailable = await fetch(origin + "/health/ready");
      expect(unavailable.status).toBe(503);
      expect(unavailable.headers.get("cache-control")).toBe("no-store");
      await expect(unavailable.json()).resolves.toEqual({
        status: "unavailable",
      });

      const recovered = await fetch(origin + "/health/ready");
      expect(recovered.status).toBe(200);
      await expect(recovered.json()).resolves.toEqual({ status: "ok" });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
