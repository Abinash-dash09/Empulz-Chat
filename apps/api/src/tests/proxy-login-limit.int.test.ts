import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import pg from "pg";
import { Redis } from "ioredis";
import { buildApp } from "../app.js";
import { hashPassword } from "../auth/argon2.js";
import { getConfig } from "../config.js";
import {
  getTestMigrationUrl,
  getTestRuntimeUrl,
  getTestValkeyUrl,
  setupTestDatabase,
} from "../db/test-setup.js";

const adminUrl = getTestMigrationUrl();
const runtimeUrl = getTestRuntimeUrl();
const testValkeyUrl = getTestValkeyUrl();

describe("Proxy Login Rate Limiting (Per Account+IP vs Shared Proxy IP)", () => {
  let adminPool: pg.Pool;
  let runtimePool: pg.Pool;
  let valkey: Redis;
  let config: ReturnType<typeof getConfig>;

  beforeAll(async () => {
    await setupTestDatabase();
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 5 });
    runtimePool = new pg.Pool({ connectionString: runtimeUrl, max: 10 });
    valkey = new Redis(testValkeyUrl);
    config = getConfig({
      NODE_ENV: "test",
      DATABASE_URL: runtimeUrl,
      DATABASE_MIGRATION_URL: adminUrl,
      TRUST_PROXY: "true",
      ORIGIN_SECRET: "proxy-secret-value-123",
      AUTO_VERIFY_EMAIL: "true",
    });
  });

  afterAll(async () => {
    await valkey?.quit();
    await runtimePool?.end();
    await adminPool?.end();
  });

  beforeEach(async () => {
    await adminPool.query("TRUNCATE TABLE sessions, users RESTART IDENTITY CASCADE");
    await valkey.flushdb();
  });

  it("limits User A after 5 failed logins behind the proxy while User B from the same proxy IP can still log in", async () => {
    const pwHash = await hashPassword("ValidPass!2026#XyZ");
    await adminPool.query(
      `INSERT INTO users (email, display_name, password_hash, email_verified_at)
       VALUES ('u1@proxy.local', 'User 1', $1, now()), ('u2@proxy.local', 'User 2', $1, now())`,
      [pwHash],
    );

    const app = await buildApp({ db: runtimePool, valkey, config }, { logger: false });
    try {
      // Simulate 5 failed logins for User 1 behind Vercel proxy (no valid x-origin-secret -> shares proxy socket IP)
      for (let i = 0; i < 5; i += 1) {
        const res = await app.inject({
          method: "POST",
          url: "/api/v1/auth/login",
          headers: { origin: config.WEB_ORIGIN },
          payload: { email: "u1@proxy.local", password: "WrongPassword!999" },
        });
        expect(res.statusCode).toBe(401);
      }

      // 6th attempt for User 1 is rate-limited with 429 + Retry-After
      const blockedRes = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin: config.WEB_ORIGIN },
        payload: { email: "u1@proxy.local", password: "WrongPassword!999" },
      });
      expect(blockedRes.statusCode).toBe(429);
      expect(Number(blockedRes.headers["retry-after"])).toBeGreaterThan(0);

      // User 2 behind the exact same proxy IP can still log in cleanly
      const user2Res = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin: config.WEB_ORIGIN },
        payload: { email: "u2@proxy.local", password: "ValidPass!2026#XyZ" },
      });
      expect(user2Res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
