import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import crypto from "node:crypto";
import pg from "pg";
import type { Redis } from "ioredis";
import WebSocket from "ws";
import { buildApp } from "../app.js";
import { getConfig } from "../config.js";
import {
  getTestMigrationUrl,
  getTestRuntimeUrl,
  getTestValkeyUrl,
  setupTestDatabase,
} from "../db/test-setup.js";
import { createValkeyClient } from "../realtime/valkey.js";

const adminUrl = getTestMigrationUrl();
const runtimeUrl = getTestRuntimeUrl();
const testValkeyUrl = getTestValkeyUrl();

describe("Email verification, Resend behavior, and gating integration tests", () => {
  let pool: pg.Pool;
  let adminPool: pg.Pool;
  let valkey: Redis;

  beforeAll(async () => {
    await setupTestDatabase();
    pool = new pg.Pool({ connectionString: runtimeUrl });
    adminPool = new pg.Pool({ connectionString: adminUrl });
    valkey = createValkeyClient(testValkeyUrl);
  });

  afterAll(async () => {
    await pool.end();
    await adminPool.end();
    await valkey.quit();
  });

  it("forgot-password replies immediately while fake fetch hangs (existing and unknown emails) and reset-password revokes sessions", async () => {
    let fetchCalls = 0;
    const hangingFetch = vi.fn(
      () =>
        new Promise<Response>(() => {
          fetchCalls += 1;
        }),
    );
    vi.stubGlobal("fetch", hangingFetch);

    const baseConfig = getConfig();
    const app = await buildApp({
      db: pool,
      valkey,
      config: {
        ...baseConfig,
        AUTO_VERIFY_EMAIL: true,
        RESEND_API_KEY: "re_test_hang",
        EMAIL_FROM: "noreply@empulz.test",
      },
    });

    try {
      const email = `hang-${crypto.randomUUID()}@empulz.test`;
      const signup = await app.inject({
        method: "POST",
        url: "/api/v1/auth/signup",
        headers: { origin: baseConfig.WEB_ORIGIN },
        payload: { email, displayName: "Hang User", password: "StrongPassword!1234" },
      });
      expect(signup.statusCode).toBe(201);
      const { accessToken } = signup.json<{ accessToken: string }>();

      const startKnown = performance.now();
      const resKnown = await app.inject({
        method: "POST",
        url: "/api/v1/auth/forgot-password",
        remoteAddress: "10.0.0.1",
        headers: { origin: baseConfig.WEB_ORIGIN },
        payload: { email },
      });
      const elapsedKnown = performance.now() - startKnown;

      const startUnknown = performance.now();
      const resUnknown = await app.inject({
        method: "POST",
        url: "/api/v1/auth/forgot-password",
        remoteAddress: "10.0.0.2",
        headers: { origin: baseConfig.WEB_ORIGIN },
        payload: { email: "unknown-user@empulz.test" },
      });
      const elapsedUnknown = performance.now() - startUnknown;

      expect(resKnown.statusCode).toBe(200);
      expect(resUnknown.statusCode).toBe(200);
      expect(resKnown.json()).toEqual(resUnknown.json());
      expect(elapsedKnown).toBeLessThan(1500);
      expect(elapsedUnknown).toBeLessThan(1500);
      expect(fetchCalls).toBe(1);

      // Reset password via DB-created token -> old session is revoked
      const rawReset = "reset_tok_" + crypto.randomBytes(16).toString("hex");
      const tokenHash = crypto.createHash("sha256").update(rawReset).digest("hex");
      const userRes = await adminPool.query<{ id: string }>(
        `SELECT id FROM users WHERE email = $1`,
        [email],
      );
      await adminPool.query(
        `INSERT INTO password_reset_tokens (user_id, token_hash, expires_at)
         VALUES ($1, $2, now() + interval '1 hour')`,
        [userRes.rows[0]!.id, tokenHash],
      );

      const resetRes = await app.inject({
        method: "POST",
        url: "/api/v1/auth/reset-password",
        headers: { origin: baseConfig.WEB_ORIGIN },
        payload: { token: rawReset, newPassword: "NewStrongPassword!1234" },
      });
      expect(resetRes.statusCode).toBe(200);

      const meAfterReset = await app.inject({
        method: "GET",
        url: "/api/v1/me",
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(meAfterReset.statusCode).toBe(401);
    } finally {
      await app.close();
      vi.unstubAllGlobals();
    }
  });

  it("enforces REQUIRE_EMAIL_VERIFICATION on API & WS, keeps signup working on send failure, and gates superadmin code when RESEND_API_KEY is set", async () => {
    let failNextEmail = true;
    const fakeFetch = vi.fn(async () => {
      if (failNextEmail) {
        return new Response("bad gateway", { status: 400 });
      }
      return new Response(JSON.stringify({ id: "sent-1" }), { status: 200 });
    });
    vi.stubGlobal("fetch", fakeFetch);

    const baseConfig = getConfig();
    const superEmail = `super-${crypto.randomUUID()}@empulz.test`;
    const app = await buildApp({
      db: pool,
      valkey,
      config: {
        ...baseConfig,
        AUTO_VERIFY_EMAIL: false,
        RESEND_API_KEY: "re_test_gate",
        EMAIL_FROM: "noreply@empulz.test",
        REQUIRE_EMAIL_VERIFICATION: true,
        TEAM_CODE_SUPERADMIN: "SuperAdmin-Test-2026",
        SUPERADMIN_EMAILS: superEmail,
      },
    });
    const addr = await app.listen({ port: 0, host: "127.0.0.1" });
    const wsUrl = addr.replace("http://", "ws://") + "/ws";

    try {
      // 1. Signup succeeds even when Resend fails
      const signup = await app.inject({
        method: "POST",
        url: "/api/v1/auth/signup",
        headers: { origin: baseConfig.WEB_ORIGIN },
        payload: { email: superEmail, displayName: "Super", password: "StrongPassword!1234" },
      });
      expect(signup.statusCode).toBe(201);
      const { accessToken, emailDeliveryEnabled, emailVerificationRequired } = signup.json<{
        accessToken: string;
        emailDeliveryEnabled: boolean;
        emailVerificationRequired: boolean;
      }>();
      expect(emailDeliveryEnabled).toBe(true);
      expect(emailVerificationRequired).toBe(true);

      // 2. Unverified user can hit /me, but is blocked on /workspaces and /auth/ws-ticket
      expect(
        (
          await app.inject({
            method: "GET",
            url: "/api/v1/me",
            headers: { authorization: `Bearer ${accessToken}` },
          })
        ).statusCode,
      ).toBe(200);

      const wsListBlocked = await app.inject({
        method: "GET",
        url: "/api/v1/workspaces",
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(wsListBlocked.statusCode).toBe(403);
      expect(wsListBlocked.json<{ error: { code: string } }>().error.code).toBe(
        "EMAIL_NOT_VERIFIED",
      );

      const ticketBlocked = await app.inject({
        method: "POST",
        url: "/api/v1/auth/ws-ticket",
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
      });
      expect(ticketBlocked.statusCode).toBe(403);

      // Direct WS ticket check: even if a ticket existed, ws-gateway rejects unverified user
      const userRow = await adminPool.query<{ id: string }>(
        `SELECT id FROM users WHERE email = $1`,
        [superEmail],
      );
      const sessionRow = await adminPool.query<{ id: string }>(
        `SELECT id FROM sessions WHERE user_id = $1 LIMIT 1`,
        [userRow.rows[0]!.id],
      );
      const forcedTicket = "forced_" + crypto.randomBytes(16).toString("hex");
      await valkey.set(
        `ws:ticket:${forcedTicket}`,
        JSON.stringify({ userId: userRow.rows[0]!.id, sessionId: sessionRow.rows[0]!.id }),
        "EX",
        30,
      );
      const ws = new WebSocket(wsUrl, {
        headers: { origin: baseConfig.WEB_ORIGIN },
      });
      const wsError = await new Promise<{ code?: string }>((resolve, reject) => {
        ws.on("error", reject);
        ws.on("open", () => {
          ws.send(JSON.stringify({ v: 1, type: "auth", ticket: forcedTicket }));
        });
        ws.on("message", (raw) => {
          const parsed = JSON.parse(raw.toString()) as { code?: string };
          resolve(parsed);
        });
      });
      ws.close();
      expect(wsError.code).toBe("EMAIL_NOT_VERIFIED");

      // 3. Logged-in resend waits and returns 502 on failure, then succeeds when Resend works
      const resendFail = await app.inject({
        method: "POST",
        url: "/api/v1/auth/verify-email/request",
        remoteAddress: "10.0.0.3",
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: {},
      });
      expect(resendFail.statusCode).toBe(502);

      failNextEmail = false;
      const resendOk = await app.inject({
        method: "POST",
        url: "/api/v1/auth/verify-email/request",
        remoteAddress: "10.0.0.4",
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: {},
      });
      expect(resendOk.statusCode).toBe(200);

      // 4. Verify user -> now /workspaces and superadmin code work
      await adminPool.query(`UPDATE users SET email_verified_at = now() WHERE email = $1`, [
        superEmail,
      ]);

      const wsListOk = await app.inject({
        method: "GET",
        url: "/api/v1/workspaces",
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(wsListOk.statusCode).toBe(200);

      const superRedeem = await app.inject({
        method: "POST",
        url: "/api/v1/team-codes/redeem",
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: { code: "SuperAdmin-Test-2026" },
      });
      expect(superRedeem.statusCode).toBe(200);

      // 5. Workspace invite with failing email send still creates invite (201) with emailSent: false
      const wsCreate = await app.inject({
        method: "POST",
        url: "/api/v1/workspaces",
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: { name: "Invite Fail Test WS" },
      });
      const wsId = wsCreate.json<{ workspace: { id: string } }>().workspace.id;

      failNextEmail = true;
      const inviteRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/invites`,
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: { email: "invitee@empulz.test", role: "member" },
      });
      expect(inviteRes.statusCode).toBe(201);
      expect(inviteRes.json<{ emailSent: boolean; emailWarning?: string }>()).toMatchObject({
        emailSent: false,
        emailWarning: expect.stringContaining("could not be sent"),
      });
    } finally {
      await app.close();
      vi.unstubAllGlobals();
    }
  });
});
