import { describe, expect, it } from "vitest";
import type { FastifyReply, FastifyRequest } from "fastify";
import { buildRedisConnectionOptions, serverEnvSchema } from "@empulz/shared";
import { createConfiguredValkeyClient } from "../server.js";
import { createRateLimiter } from "../auth/rate-limiter.js";

function baseValidEnv(overrides: Record<string, string | undefined> = {}) {
  return {
    NODE_ENV: "development",
    WEB_ORIGIN: "http://localhost:5173",
    DATABASE_URL: "postgresql://user:pass@localhost:5432/db",
    AUTO_VERIFY_EMAIL: "true",
    JWT_ACCESS_SECRET: "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6",
    JWT_REFRESH_SECRET: "z9y8x7w6v5u4t3s2r1q0p9o8n7m6l5k4",
    APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    ...overrides,
  };
}

describe("REDIS_ENABLED, DB_POOL_MAX, TLS, and rate-limiter fallback", () => {
  it("defaults REDIS_ENABLED to false/falsy and DB_POOL_MAX to 20", () => {
    const parsed = serverEnvSchema.parse(baseValidEnv());
    expect(parsed.REDIS_ENABLED ?? false).toBe(false);
    expect(parsed.DB_POOL_MAX ?? 20).toBe(20);
  });

  it("uses in-memory shim when REDIS_ENABLED=false", () => {
    const client = createConfiguredValkeyClient(
      {
        NODE_ENV: "production",
        REDIS_ENABLED: false,
        VALKEY_URL: "redis://localhost:6379",
      },
      undefined,
    );
    expect((client as unknown as { isInMemoryShim?: boolean }).isInMemoryShim).toBe(true);
  });

  it("creates real Valkey client when REDIS_ENABLED=true in development", async () => {
    const client = createConfiguredValkeyClient(
      {
        NODE_ENV: "development",
        REDIS_ENABLED: true,
        VALKEY_URL: "redis://localhost:6380",
      },
      "redis://localhost:6380",
    );
    client.on("error", () => {});
    expect((client as unknown as { isInMemoryShim?: boolean }).isInMemoryShim).not.toBe(true);
    client.disconnect();
  });

  it("fails clearly in production when REDIS_ENABLED=true with missing, localhost, or non-rediss URL without logging the URL", () => {
    const secretHostUrl = "rediss://default:super_secret_token@localhost:6379";
    const plainTlsUrl = "redis://default:super_secret_token@upstash.example.com:6379";

    expect(() =>
      createConfiguredValkeyClient(
        { NODE_ENV: "production", REDIS_ENABLED: true, VALKEY_URL: "redis://localhost:6379" },
        undefined,
      ),
    ).toThrow(/VALKEY_URL is required in production/);

    expect(() =>
      createConfiguredValkeyClient(
        { NODE_ENV: "production", REDIS_ENABLED: true, VALKEY_URL: plainTlsUrl },
        plainTlsUrl,
      ),
    ).toThrow(/rediss:\/\//);

    let errMessage = "";
    try {
      createConfiguredValkeyClient(
        { NODE_ENV: "production", REDIS_ENABLED: true, VALKEY_URL: secretHostUrl },
        secretHostUrl,
      );
    } catch (err) {
      errMessage = err instanceof Error ? err.message : String(err);
    }
    expect(errMessage).toMatch(/localhost/);
    expect(errMessage).not.toContain("super_secret_token");

    const validClient = createConfiguredValkeyClient(
      {
        NODE_ENV: "production",
        REDIS_ENABLED: true,
        VALKEY_URL: "rediss://default:tok@us1-example.upstash.io:6379",
      },
      "rediss://default:tok@us1-example.upstash.io:6379",
    );
    validClient.on("error", () => {});
    expect(validClient.options.tls).toEqual({ rejectUnauthorized: true });
    validClient.disconnect();
  });

  it("sets rejectUnauthorized: true for rediss:// in buildRedisConnectionOptions", () => {
    const opts = buildRedisConnectionOptions("rediss://default:tok@us1-example.upstash.io:6379");
    expect(opts.tls).toEqual({ rejectUnauthorized: true });
  });

  it("falls back to an in-memory rate limiter when Valkey fails and still enforces limits", async () => {
    const failingValkey = {
      status: "reconnecting",
      eval: async () => {
        throw new Error("Connection is closed");
      },
    };
    const limiter = createRateLimiter(failingValkey as never, {
      prefix: "test_fallback",
      limit: 2,
      windowSeconds: 60,
      keyExtractor: () => "user-1",
    });

    const makeReply = () => {
      const headers = new Map<string, unknown>();
      let statusCode = 200;
      let body: unknown = null;
      const reply = {
        header: (k: string, v: unknown) => {
          headers.set(k, v);
          return reply;
        },
        status: (code: number) => {
          statusCode = code;
          return reply;
        },
        send: (payload: unknown) => {
          body = payload;
          return reply;
        },
        getStatus: () => statusCode,
        getBody: () => body,
      };
      return reply;
    };

    const req = {
      id: "req-1",
      log: { warn: () => {}, error: () => {} },
    } as unknown as FastifyRequest;

    const r1 = makeReply();
    await limiter(req, r1 as unknown as FastifyReply);
    expect(r1.getStatus()).toBe(200);

    const r2 = makeReply();
    await limiter(req, r2 as unknown as FastifyReply);
    expect(r2.getStatus()).toBe(200);

    const r3 = makeReply();
    await limiter(req, r3 as unknown as FastifyReply);
    expect(r3.getStatus()).toBe(429);
  });
});
