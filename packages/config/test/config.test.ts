import { describe, expect, it } from "vitest";
import { readApiConfig, readWorkerConfig } from "../src/index.js";

describe("service configuration", () => {
  it("loads bounded local defaults without embedding credentials", () => {
    expect(
      readApiConfig({ DATABASE_URL: "postgresql://localhost/endercharts" }),
    ).toMatchObject({
      host: "127.0.0.1",
      port: 3001,
      database: {
        maxConnections: 5,
        connectionTimeoutMs: 2000,
        statementTimeoutMs: 3000,
      },
    });
    expect(
      readWorkerConfig({ QUEUE_REDIS_URL: "redis://localhost:6379" }),
    ).toMatchObject({
      port: 3002,
      queue: { prefix: "endercharts-local" },
      concurrency: 2,
    });
  });

  it("uses a separate TLS connection and explicit authenticated namespace for collection", () => {
    const fixtures = {
      APP_ENV: "test",
      ENDERCHARTS_FIXTURES: "1",
      WORKER_DATABASE_URL:
        "postgresql://example-worker:fixture@localhost/endercharts_fixture_sample",
      QUEUE_REDIS_URL: "redis://example-user:fixture@localhost:6379",
      QUEUE_PREFIX: "phase7-test",
    };
    expect(readWorkerConfig(fixtures).collection).toMatchObject({
      fixture: true,
      database: { url: fixtures.WORKER_DATABASE_URL },
    });
    expect(() =>
      readWorkerConfig({
        ...fixtures,
        QUEUE_REDIS_URL: "redis://localhost:6379",
      }),
    ).toThrow(/authenticated Redis/);
    expect(() =>
      readWorkerConfig({
        ...fixtures,
        WORKER_DATABASE_URL: "postgresql://localhost/ordinary",
      }),
    ).toThrow(/isolated local fixture/);
    expect(() =>
      readWorkerConfig({
        APP_ENV: "staging",
        QUEUE_PREFIX: "staging-jobs",
        QUEUE_REDIS_URL: "rediss://example-worker:fixture@localhost:6379",
        WORKER_DATABASE_URL:
          "postgresql://example-worker@localhost/endercharts?sslmode=require",
      }),
    ).toThrow(/WORKER_DATABASE_URL must enable verified TLS/);
  });

  it("rejects invalid values without revealing credential material", () => {
    expect(() =>
      readApiConfig({ DATABASE_URL: "invalid-sensitive-value" }),
    ).toThrow(/^DATABASE_URL must be a valid service URL$/);
    expect(() =>
      readWorkerConfig({
        QUEUE_REDIS_URL: "redis://localhost",
        WORKER_CONCURRENCY: "NaN",
      }),
    ).toThrow(/^WORKER_CONCURRENCY must be an integer/);
  });

  it("defaults production-mode starts to secure transport", () => {
    expect(() =>
      readApiConfig({
        NODE_ENV: "production",
        DATABASE_URL: "postgres://localhost/endercharts",
      }),
    ).toThrow(/verified TLS/);
    expect(() =>
      readWorkerConfig({
        NODE_ENV: "production",
        QUEUE_PREFIX: "production",
        QUEUE_REDIS_URL: "redis://localhost",
      }),
    ).toThrow(/QUEUE_REDIS_URL/);
  });

  it("requires verified staging database transport and a dedicated Redis namespace", () => {
    expect(() =>
      readApiConfig({
        APP_ENV: "staging",
        DATABASE_URL:
          "postgresql://localhost/db?sslmode=verify-full&sslmode=disable",
      }),
    ).toThrow(/verified TLS/);
    expect(
      readApiConfig({
        APP_ENV: "staging",
        DATABASE_URL: "postgresql://localhost/db?sslmode=verify-full",
      }).database.maxConnections,
    ).toBe(5);
    expect(() =>
      readWorkerConfig({
        APP_ENV: "production",
        QUEUE_REDIS_URL: "rediss://example.test",
      }),
    ).toThrow(/QUEUE_PREFIX/);
    expect(() =>
      readWorkerConfig({
        APP_ENV: "production",
        QUEUE_PREFIX: "production",
        QUEUE_REDIS_URL: "redis://example.test",
      }),
    ).toThrow(/QUEUE_REDIS_URL/);
  });
});
