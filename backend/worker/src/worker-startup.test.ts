import { describe, expect, it, vi } from "vitest";
import { BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS, createThrottledErrorLogger } from "./bullmq.js";
import { shouldStartEmailWorker, validateWorkerValkeyConfig } from "./index.js";

describe("worker startup config, low-overhead options, and throttled error logger", () => {
  it("configures drainDelay=60 and stalledInterval=120000 for all workers", () => {
    expect(BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS).toEqual({
      drainDelay: 60,
      stalledInterval: 120_000,
    });
  });

  it("validates VALKEY_URL in production when REDIS_ENABLED=true without leaking secrets", () => {
    expect(() =>
      validateWorkerValkeyConfig(
        { NODE_ENV: "development", REDIS_ENABLED: false, VALKEY_URL: "redis://localhost:6379" },
        undefined,
      ),
    ).not.toThrow();

    expect(() =>
      validateWorkerValkeyConfig(
        { NODE_ENV: "production", REDIS_ENABLED: false, VALKEY_URL: "redis://localhost:6379" },
        undefined,
      ),
    ).not.toThrow();

    expect(() =>
      validateWorkerValkeyConfig(
        { NODE_ENV: "production", REDIS_ENABLED: true, VALKEY_URL: "redis://localhost:6379" },
        undefined,
      ),
    ).toThrow(/VALKEY_URL is required in production/);

    expect(() =>
      validateWorkerValkeyConfig(
        {
          NODE_ENV: "production",
          REDIS_ENABLED: true,
          VALKEY_URL: "redis://default:secret_tok@upstash.example.com:6379",
        },
        "redis://default:secret_tok@upstash.example.com:6379",
      ),
    ).toThrow(/rediss:\/\//);

    let msg = "";
    try {
      validateWorkerValkeyConfig(
        {
          NODE_ENV: "production",
          REDIS_ENABLED: true,
          VALKEY_URL: "rediss://default:secret_tok@localhost:6379",
        },
        "rediss://default:secret_tok@localhost:6379",
      );
    } catch (err) {
      msg = err instanceof Error ? err.message : String(err);
    }
    expect(msg).toMatch(/localhost/);
    expect(msg).not.toContain("secret_tok");

    expect(() =>
      validateWorkerValkeyConfig(
        {
          NODE_ENV: "production",
          REDIS_ENABLED: true,
          VALKEY_URL: "rediss://default:secret_tok@us1-example.upstash.io:6379",
        },
        "rediss://default:secret_tok@us1-example.upstash.io:6379",
      ),
    ).not.toThrow();
  });

  it("skips Mailpit email worker in production or when RESEND_API_KEY is set", () => {
    expect(shouldStartEmailWorker({ NODE_ENV: "development", RESEND_API_KEY: undefined })).toBe(
      true,
    );
    expect(shouldStartEmailWorker({ NODE_ENV: "development", RESEND_API_KEY: "re_test_123" })).toBe(
      false,
    );
    expect(shouldStartEmailWorker({ NODE_ENV: "production", RESEND_API_KEY: undefined })).toBe(
      false,
    );
  });

  it("throttles repeated connection error logs within the interval", () => {
    const fn = vi.fn();
    const log = createThrottledErrorLogger(fn, 30_000);
    const err = new Error("ECONNREFUSED");
    log(err, "q1");
    log(err, "q1");
    log(err, "q1");
    log(err, "q2");
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
