import crypto from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import pg from "pg";
import { Redis } from "ioredis";
import { buildApp } from "../app.js";
import { getConfig } from "../config.js";
import { signAccessToken } from "../auth/jwt.js";
import { generateOpaqueToken, hashRefreshToken } from "../auth/tokens.js";
import {
  getTestMigrationUrl,
  getTestRuntimeUrl,
  getTestValkeyUrl,
  setupTestDatabase,
} from "../db/test-setup.js";
import { encryptOAuthToken } from "../integrations/google/crypto.js";
import { createMemoryValkeyClient } from "../realtime/memory-valkey.js";
import { withTenantContext } from "../security/rls-context.js";

const adminUrl = getTestMigrationUrl();
const runtimeUrl = getTestRuntimeUrl();

describe("Google Calendar On-Demand Sync & RLS Isolation", () => {
  let adminPool: pg.Pool;
  let runtimePool: pg.Pool;
  let config: ReturnType<typeof getConfig>;

  beforeAll(async () => {
    await setupTestDatabase();
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 5 });
    runtimePool = new pg.Pool({ connectionString: runtimeUrl, max: 10 });
    config = getConfig({
      NODE_ENV: "test",
      DATABASE_URL: runtimeUrl,
      DATABASE_MIGRATION_URL: adminUrl,
      APP_ENCRYPTION_KEY: crypto.randomBytes(32).toString("base64"),
      GOOGLE_CLIENT_ID: "test-client-id",
      GOOGLE_CLIENT_SECRET: "test-client-secret",
    });
  });

  afterAll(async () => {
    await runtimePool?.end();
    await adminPool?.end();
  });

  beforeEach(async () => {
    await adminPool.query(
      "TRUNCATE TABLE calendar_events_cache, user_calendar_connections, sessions, users RESTART IDENTITY CASCADE",
    );
  });

  async function createAuthedUser(email: string, displayName: string) {
    const userRes = await adminPool.query<{ id: string }>(
      `INSERT INTO users (email, display_name, email_verified_at)
       VALUES ($1, $2, now())
       RETURNING id`,
      [email, displayName],
    );
    const userId = userRes.rows[0]!.id;
    const sessionRes = await adminPool.query<{ id: string }>(
      `INSERT INTO sessions (user_id, refresh_token_hash, expires_at)
       VALUES ($1, $2, now() + interval '7 days')
       RETURNING id`,
      [userId, hashRefreshToken(generateOpaqueToken(), config.JWT_REFRESH_SECRET)],
    );
    const sessionId = sessionRes.rows[0]!.id;
    const token = await signAccessToken({ userId, sessionId }, config.JWT_ACCESS_SECRET);
    return { userId, sessionId, token };
  }

  async function seedConnection(
    userId: string,
    googleEmail: string,
    lastSyncedAt: Date | null = null,
  ) {
    const encryptedRefresh = encryptOAuthToken("refresh-token-123");
    const encryptedAccess = encryptOAuthToken("access-token-123");
    const res = await withTenantContext(runtimePool, { userId }, async (_tx, client) => {
      return client.query<{ id: string }>(
        `INSERT INTO user_calendar_connections (
           user_id, google_email, encrypted_refresh_token, encrypted_access_token,
           token_expires_at, last_synced_at
         )
         VALUES ($1, $2, $3, $4, now() + interval '1 hour', $5)
         RETURNING id`,
        [userId, googleEmail, encryptedRefresh, encryptedAccess, lastSyncedAt],
      );
    });
    return res.rows[0]!.id;
  }

  it("syncs recurring/all-day/cancelled events on demand and limits sync to 1/min per user", async () => {
    const user = await createAuthedUser("alice@test.local", "Alice");
    await seedConnection(user.userId, "alice@gmail.com", null);

    const startFuture = new Date(Date.now() + 30 * 60_000).toISOString();
    const endFuture = new Date(Date.now() + 90 * 60_000).toISOString();
    const todayDate = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const tomorrowDate = new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

    const fetchImpl = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          nextSyncToken: "sync-tok-1",
          items: [
            {
              id: "evt-meet-1",
              status: "confirmed",
              summary: "Standup",
              hangoutLink: "https://meet.google.com/abc-defg-hij",
              start: { dateTime: startFuture },
              end: { dateTime: endFuture },
            },
            {
              id: "evt-allday-1",
              status: "confirmed",
              summary: "Company Offsite",
              start: { date: todayDate },
              end: { date: tomorrowDate },
            },
            {
              id: "evt-cancelled-1",
              status: "cancelled",
              summary: "Cancelled Sync",
              start: { dateTime: startFuture },
              end: { dateTime: endFuture },
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    });

    const valkey = createMemoryValkeyClient();
    const app = await buildApp(
      { db: runtimePool, valkey, config, fetchImpl: fetchImpl as unknown as typeof fetch },
      { logger: false },
    );

    try {
      const res1 = await app.inject({
        method: "GET",
        url: "/api/v1/integrations/google/events",
        headers: { authorization: `Bearer ${user.token}` },
      });
      expect(res1.statusCode).toBe(200);
      const body1 = res1.json<{
        connected: boolean;
        rateLimited: boolean;
        events: Array<{
          googleEventId: string;
          summary: string;
          isAllDay: boolean;
          meetingLink: string | null;
        }>;
      }>();
      expect(body1.connected).toBe(true);
      expect(body1.rateLimited).toBe(false);
      expect(body1.events).toHaveLength(2);
      expect(body1.events.map((e) => e.googleEventId)).toEqual(["evt-meet-1", "evt-allday-1"]);
      expect(body1.events[0]?.meetingLink).toBe("https://meet.google.com/abc-defg-hij");
      expect(body1.events[1]?.isAllDay).toBe(true);
      expect(fetchImpl).toHaveBeenCalledTimes(1);

      // Second immediate call must NOT call Google API (1/min cooldown)
      const res2 = await app.inject({
        method: "GET",
        url: "/api/v1/integrations/google/events",
        headers: { authorization: `Bearer ${user.token}` },
      });
      expect(res2.statusCode).toBe(200);
      const body2 = res2.json<{ rateLimited: boolean; events: unknown[] }>();
      expect(body2.rateLimited).toBe(true);
      expect(body2.events).toHaveLength(2);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      await app.close();
    }
  });

  it("returns cached events with syncError when Google fails, and accessExpired when token is rejected", async () => {
    const user = await createAuthedUser("bob@test.local", "Bob");
    const connId = await seedConnection(user.userId, "bob@gmail.com", null);

    await withTenantContext(runtimePool, { userId: user.userId }, async (_tx, client) => {
      await client.query(
        `INSERT INTO calendar_events_cache (
           user_id, connection_id, google_event_id, summary, start_time, end_time, status
         )
         VALUES ($1, $2, 'cached-1', 'Cached Meeting', now() + interval '1 hour', now() + interval '2 hour', 'confirmed')`,
        [user.userId, connId],
      );
    });

    const fetch500 = vi.fn(async () => new Response("upstream error", { status: 500 }));
    const app500 = await buildApp(
      {
        db: runtimePool,
        valkey: createMemoryValkeyClient(),
        config,
        fetchImpl: fetch500 as unknown as typeof fetch,
      },
      { logger: false },
    );

    try {
      const res = await app500.inject({
        method: "GET",
        url: "/api/v1/integrations/google/events",
        headers: { authorization: `Bearer ${user.token}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json<{
        connected: boolean;
        accessExpired: boolean;
        syncError: string | null;
        events: Array<{ googleEventId: string }>;
      }>();
      expect(body.connected).toBe(true);
      expect(body.accessExpired).toBe(false);
      expect(body.syncError).toContain("last saved meetings");
      expect(body.events.map((e) => e.googleEventId)).toEqual(["cached-1"]);
    } finally {
      await app500.close();
    }

    const fetch401 = vi.fn(async () => new Response("invalid token", { status: 401 }));
    const app401 = await buildApp(
      {
        db: runtimePool,
        valkey: createMemoryValkeyClient(),
        config,
        fetchImpl: fetch401 as unknown as typeof fetch,
      },
      { logger: false },
    );

    try {
      const res = await app401.inject({
        method: "GET",
        url: "/api/v1/integrations/google/events",
        headers: { authorization: `Bearer ${user.token}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json<{ accessExpired: boolean; syncError: string | null }>();
      expect(body.accessExpired).toBe(true);
      expect(body.syncError).toContain("expired");

      const manualExpiredRes = await app401.inject({
        method: "POST",
        url: "/api/v1/integrations/google/sync",
        headers: { origin: config.WEB_ORIGIN, authorization: `Bearer ${user.token}` },
        payload: {},
      });
      expect(manualExpiredRes.statusCode).toBe(409);
      expect(manualExpiredRes.json()).toMatchObject({
        error: { code: "GOOGLE_RECONNECT_REQUIRED" },
        accessExpired: true,
        syncedEventsCount: 0,
      });
    } finally {
      await app401.close();
    }
  });

  it("enforces RLS so user A never sees user B's calendar events", async () => {
    const userA = await createAuthedUser("usera@test.local", "User A");
    const userB = await createAuthedUser("userb@test.local", "User B");
    const connA = await seedConnection(userA.userId, "a@gmail.com", new Date());
    const connB = await seedConnection(userB.userId, "b@gmail.com", new Date());

    await withTenantContext(runtimePool, { userId: userA.userId }, async (_tx, client) => {
      await client.query(
        `INSERT INTO calendar_events_cache (
           user_id, connection_id, google_event_id, summary, start_time, end_time, status
         ) VALUES ($1, $2, 'a-evt', 'Alice Private 1:1', now() + interval '1 hour', now() + interval '2 hour', 'confirmed')`,
        [userA.userId, connA],
      );
    });

    await withTenantContext(runtimePool, { userId: userB.userId }, async (_tx, client) => {
      await client.query(
        `INSERT INTO calendar_events_cache (
           user_id, connection_id, google_event_id, summary, start_time, end_time, status
         ) VALUES ($1, $2, 'b-evt', 'Bob Secret Board', now() + interval '1 hour', now() + interval '2 hour', 'confirmed')`,
        [userB.userId, connB],
      );
    });

    const app = await buildApp(
      { db: runtimePool, valkey: createMemoryValkeyClient(), config },
      { logger: false },
    );

    try {
      const resA = await app.inject({
        method: "GET",
        url: "/api/v1/integrations/google/events",
        headers: { authorization: `Bearer ${userA.token}` },
      });
      expect(resA.statusCode).toBe(200);
      const eventsA = resA.json<{ events: Array<{ googleEventId: string; summary: string }> }>()
        .events;
      expect(eventsA.map((e) => e.googleEventId)).toEqual(["a-evt"]);
      expect(eventsA.some((e) => e.summary.includes("Bob"))).toBe(false);
    } finally {
      await app.close();
    }
  });

  it("allows immediate manual sync after automatic sync and applies 10s manual cooldown on both memory shim and real Valkey", async () => {
    const startFuture = new Date(Date.now() + 30 * 60_000).toISOString();
    const endFuture = new Date(Date.now() + 90 * 60_000).toISOString();

    for (const mode of ["memory", "valkey"] as const) {
      const user = await createAuthedUser(`manual-${mode}@test.local`, `Manual ${mode}`);
      await seedConnection(user.userId, `manual-${mode}@gmail.com`, null);

      const fetchImpl = vi.fn(async () => {
        return new Response(
          JSON.stringify({
            nextSyncToken: `tok-${mode}`,
            items: [
              {
                id: `evt-${mode}-1`,
                status: "confirmed",
                summary: "Sync Test Event",
                start: { dateTime: startFuture },
                end: { dateTime: endFuture },
              },
            ],
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      });

      const realValkey = mode === "valkey" ? new Redis(getTestValkeyUrl()) : null;
      if (realValkey) {
        await realValkey.del(`gcal:ondemand:${user.userId}`, `gcal:manual-sync:${user.userId}`);
      }
      const valkey = realValkey ?? createMemoryValkeyClient();

      const app = await buildApp(
        { db: runtimePool, valkey, config, fetchImpl: fetchImpl as unknown as typeof fetch },
        { logger: false },
      );

      try {
        // 1. Automatic sync via GET /events
        const autoRes = await app.inject({
          method: "GET",
          url: "/api/v1/integrations/google/events",
          headers: { authorization: `Bearer ${user.token}` },
        });
        expect(autoRes.statusCode).toBe(200);
        expect(autoRes.json<{ rateLimited: boolean }>().rateLimited).toBe(false);
        expect(fetchImpl).toHaveBeenCalledTimes(1);

        // 2. Immediate manual sync via POST /sync must still run and return syncedEventsCount
        const manualRes1 = await app.inject({
          method: "POST",
          url: "/api/v1/integrations/google/sync",
          headers: { origin: config.WEB_ORIGIN, authorization: `Bearer ${user.token}` },
          payload: {},
        });
        expect(manualRes1.statusCode).toBe(200);
        expect(manualRes1.json()).toMatchObject({
          ok: true,
          rateLimited: false,
          syncedEventsCount: 1,
        });
        expect(fetchImpl).toHaveBeenCalledTimes(2);

        // 3. Second immediate manual sync within 10s hits manual cooldown with clear 429 & syncedEventsCount: 0
        const manualRes2 = await app.inject({
          method: "POST",
          url: "/api/v1/integrations/google/sync",
          headers: { origin: config.WEB_ORIGIN, authorization: `Bearer ${user.token}` },
          payload: {},
        });
        expect(manualRes2.statusCode).toBe(429);
        expect(manualRes2.json()).toMatchObject({
          ok: false,
          rateLimited: true,
          syncedEventsCount: 0,
        });
        expect(fetchImpl).toHaveBeenCalledTimes(2);
      } finally {
        await app.close();
        if (realValkey) {
          await realValkey.del(`gcal:ondemand:${user.userId}`, `gcal:manual-sync:${user.userId}`);
          await realValkey.quit();
        }
      }
    }
  });
});
