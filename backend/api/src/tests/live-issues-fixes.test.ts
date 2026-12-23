import { describe, expect, it } from "vitest";
import type { FastifyRequest } from "fastify";
import { buildApp } from "../app.js";
import { buildRefreshCookieOptions } from "../auth/cookies.js";
import { extractClientIp } from "../auth/rate-limiter.js";
import { createMemoryValkeyClient } from "../realtime/memory-valkey.js";

const testConfig = {
  NODE_ENV: "test" as const,
  PORT: 4000,
  LOG_LEVEL: "info" as const,
  WEB_ORIGIN: "http://localhost:5173",
  DATABASE_URL: "postgresql://empulz_app:empulz_app_dev_password@localhost:5433/empulz_chat",
  DATABASE_MIGRATION_URL: "postgresql://empulz:empulz_dev_password@localhost:5433/empulz_chat",
  VALKEY_URL: "redis://localhost:6380",
  AUTO_VERIFY_EMAIL: true,
  JWT_ACCESS_SECRET: "k8xL9pQ2mZ4vB7cD1eF3aH5jK6nM8oP0qR2sT4uV6wX8",
  JWT_REFRESH_SECRET: "y9zB1cD3eF5gH7jK9mN1oP3qR5sT7uV9wX1yZ3aB5cD7",
  GITHUB_REDIRECT_URI: "http://localhost:4000/api/v1/integrations/github/callback",
  GOOGLE_REDIRECT_URI: "http://localhost:4000/api/v1/integrations/google/callback",
};

describe("Live Issues Fixes (Cookies, Cache-Control, MemoryValkey NX)", () => {
  it("supports NX in createMemoryValkeyClient.set for 1/min cooldowns", async () => {
    const valkey = createMemoryValkeyClient();
    const first = await valkey.set!("gcal:ondemand:user-1", "1", "EX", 60, "NX");
    const second = await valkey.set!("gcal:ondemand:user-1", "1", "EX", 60, "NX");
    expect(first).toBe("OK");
    expect(second).toBeNull();
  });

  it("keeps localhost dev cookies non-Secure even if COOKIE_CROSS_DOMAIN=true, while production stays Secure", () => {
    expect(
      buildRefreshCookieOptions({ NODE_ENV: "development", COOKIE_CROSS_DOMAIN: true }),
    ).toEqual({
      httpOnly: true,
      sameSite: "strict",
      secure: false,
      path: "/api/v1/auth",
    });

    expect(
      buildRefreshCookieOptions({ NODE_ENV: "production", COOKIE_CROSS_DOMAIN: true }),
    ).toEqual({
      httpOnly: true,
      sameSite: "none",
      secure: true,
      path: "/api/v1/auth",
    });

    expect(
      buildRefreshCookieOptions({ NODE_ENV: "production", COOKIE_CROSS_DOMAIN: false }),
    ).toEqual({
      httpOnly: true,
      sameSite: "strict",
      secure: true,
      path: "/api/v1/auth",
    });
  });

  it("sets Cache-Control: private, no-store on /api/v1/ responses", async () => {
    const app = await buildApp(
      {
        db: { query: async () => ({ rows: [], rowCount: 0 }) },
        valkey: createMemoryValkeyClient(),
        config: testConfig,
      },
      { logger: false },
    );
    try {
      const res = await app.inject({ method: "GET", url: "/api/v1/workspaces" });
      expect(res.statusCode).toBe(401);
      expect(res.headers["cache-control"]).toBe("private, no-store");
    } finally {
      await app.close();
    }
  });

  it("ignores forged x-forwarded-for when ORIGIN_SECRET does not match, and honors it when matching", () => {
    const req = {
      headers: {
        "x-forwarded-for": "198.51.100.42",
        "x-origin-secret": "wrong-secret",
      },
      socket: { remoteAddress: "203.0.113.10" },
      ip: "203.0.113.10",
    } as unknown as FastifyRequest;

    expect(extractClientIp(req, true, "real-secret-123")).toBe("203.0.113.10");

    const trustedReq = {
      headers: {
        "x-forwarded-for": "198.51.100.42",
        "x-origin-secret": "real-secret-123",
      },
      socket: { remoteAddress: "203.0.113.10" },
      ip: "203.0.113.10",
    } as unknown as FastifyRequest;

    expect(extractClientIp(trustedReq, true, "real-secret-123")).toBe("198.51.100.42");
  });
});
