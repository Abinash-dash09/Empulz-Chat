import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import pg from "pg";
import { Redis } from "ioredis";
import type { FastifyInstance } from "fastify";
import { DEFAULT_SERVER_ID } from "@empulz/shared";
import { buildApp } from "../app.js";
import { getConfig } from "../config.js";
import { signAccessToken } from "../auth/jwt.js";
import {
  getTestMigrationUrl,
  getTestRuntimeUrl,
  getTestValkeyUrl,
  setupTestDatabase,
} from "../db/test-setup.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const adminUrl = getTestMigrationUrl();
const runtimeUrl = getTestRuntimeUrl();
const testValkeyUrl = getTestValkeyUrl();

describe("Public channels auto-membership, hidden locked channels, admin team access & migration 0049", () => {
  let app: FastifyInstance;
  let adminPool: pg.Pool;
  let runtimePool: pg.Pool;
  let valkey: Redis;

  beforeAll(async () => {
    await setupTestDatabase();
    adminPool = new pg.Pool({ connectionString: adminUrl });
    runtimePool = new pg.Pool({ connectionString: runtimeUrl });
    valkey = new Redis(testValkeyUrl, { maxRetriesPerRequest: 3 });

    const config = {
      ...getConfig(),
      SUPERADMIN_EMAILS: "boss@acme.com",
      TEAM_CODE_TECH: "Tech-Code-2026",
      TEAM_CODE_SALES: "Sales-Code-2026",
      TEAM_CODE_GENERAL: "General-Code-2026",
      TEAM_CODE_SUPERADMIN: "Super-Secret-2026",
    };
    app = await buildApp({
      db: runtimePool,
      valkey,
      config,
    });
    await app.ready();
  });

  afterAll(async () => {
    await app.close();
    await valkey.quit();
    await runtimePool.end();
    await adminPool.end();
  });

  beforeEach(async () => {
    const client = await adminPool.connect();
    try {
      await client.query(`TRUNCATE users, workspaces RESTART IDENTITY CASCADE`);
    } finally {
      client.release();
    }
    await valkey.flushdb();
  });

  async function createTestUser(email: string, displayName: string, isSuperAdmin = false) {
    const userId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();
    const client = await adminPool.connect();
    try {
      await client.query(
        `INSERT INTO users (id, email, password_hash, display_name, email_verified_at, is_super_admin)
         VALUES ($1, $2, 'hash', $3, now(), $4)`,
        [userId, email, displayName, isSuperAdmin],
      );
      await client.query(
        `INSERT INTO sessions (id, user_id, refresh_token_hash, expires_at, ip_address, user_agent)
         VALUES ($1, $2, 'hash', now() + interval '1 day', '127.0.0.1', 'vitest')`,
        [sessionId, userId],
      );
    } finally {
      client.release();
    }

    const token = await signAccessToken({ userId, sessionId }, getConfig().JWT_ACCESS_SECRET);
    return { userId, sessionId, token };
  }

  function authed(token: string, withJson = false) {
    return {
      authorization: `Bearer ${token}`,
      origin: getConfig().WEB_ORIGIN,
      ...(withJson ? { "content-type": "application/json" } : {}),
    };
  }

  it("auto-adds current non-guest members and later joiners to public channels without unreads or notifications", async () => {
    const admin = await createTestUser("admin@acme.com", "Admin", true);
    const member = await createTestUser("member@acme.com", "Member");
    const guest = await createTestUser("guest@acme.com", "Guest");
    const laterJoiner = await createTestUser("later@acme.com", "Later");

    const wsRes = await app.inject({
      method: "POST",
      url: "/api/v1/workspaces",
      headers: authed(admin.token, true),
      payload: { name: "PubWs" },
    });
    expect(wsRes.statusCode).toBe(201);
    const wsId = wsRes.json().workspace.id as string;

    // Add member and guest directly to workspace
    await adminPool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role, is_guest)
       VALUES ($1, $2, 'member', false), ($1, $3, 'member', true)`,
      [wsId, member.userId, guest.userId],
    );

    // Admin creates a new public channel
    const chRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${wsId}/channels`,
      headers: authed(admin.token, true),
      payload: { name: "engineering", type: "public" },
    });
    expect(chRes.statusCode).toBe(201);
    const engId = chRes.json().channel.id as string;

    // Member is auto-added; guest is excluded
    const memRows = await adminPool.query<{ user_id: string }>(
      `SELECT user_id FROM channel_members WHERE channel_id = $1`,
      [engId],
    );
    const memIds = memRows.rows.map((r) => r.user_id);
    expect(memIds).toContain(admin.userId);
    expect(memIds).toContain(member.userId);
    expect(memIds).not.toContain(guest.userId);

    // No extra "joined" messages for auto-added member, only creator's join notice
    const msgsRes = await adminPool.query<{ kind: string; body: string }>(
      `SELECT kind, body FROM messages WHERE channel_id = $1`,
      [engId],
    );
    expect(msgsRes.rows.length).toBe(1);

    // Member sees engineering with no unread
    const memberChannels = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${wsId}/channels`,
      headers: authed(member.token),
    });
    expect(memberChannels.statusCode).toBe(200);
    const engDto = (memberChannels.json().channels as Array<Record<string, unknown>>).find(
      (c) => c.id === engId,
    );
    expect(engDto).toBeDefined();
    expect(engDto!.isMember).toBe(true);
    expect(engDto!.hasUnread).toBe(false);

    // Later joiner joins via invite -> automatically in engineering too, with no unread
    const invRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${wsId}/invites`,
      headers: authed(admin.token, true),
      payload: { maxUses: 5 },
    });
    expect(invRes.statusCode).toBe(201);
    const token = invRes.json().invite.token as string;

    const redeemRes = await app.inject({
      method: "POST",
      url: `/api/v1/invites/redeem`,
      headers: authed(laterJoiner.token, true),
      payload: { token },
    });
    expect(redeemRes.statusCode).toBe(200);

    const laterChannels = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${wsId}/channels`,
      headers: authed(laterJoiner.token),
    });
    const laterEng = (laterChannels.json().channels as Array<Record<string, unknown>>).find(
      (c) => c.id === engId,
    );
    expect(laterEng).toBeDefined();
    expect(laterEng!.isMember).toBe(true);
    expect(laterEng!.hasUnread).toBe(false);
  });

  it("private->public and unarchive add missing non-guest members", async () => {
    const admin = await createTestUser("admin2@acme.com", "Admin2", true);
    const member = await createTestUser("member2@acme.com", "Member2");
    const guest = await createTestUser("guest2@acme.com", "Guest2");

    const wsRes = await app.inject({
      method: "POST",
      url: "/api/v1/workspaces",
      headers: authed(admin.token, true),
      payload: { name: "ConvWs" },
    });
    const wsId = wsRes.json().workspace.id as string;

    await adminPool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role, is_guest)
       VALUES ($1, $2, 'member', false), ($1, $3, 'member', true)`,
      [wsId, member.userId, guest.userId],
    );

    // 1. Create private channel -> member is NOT in it
    const privRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${wsId}/channels`,
      headers: authed(admin.token, true),
      payload: { name: "secret-turned-open", type: "private" },
    });
    expect(privRes.statusCode).toBe(201);
    const privId = privRes.json().channel.id as string;

    // Convert private -> public
    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/workspaces/${wsId}/channels/${privId}`,
      headers: authed(admin.token, true),
      payload: { type: "public" },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().channel.type).toBe("public");

    const memAfterConvert = await adminPool.query<{ user_id: string }>(
      `SELECT user_id FROM channel_members WHERE channel_id = $1`,
      [privId],
    );
    expect(memAfterConvert.rows.map((r) => r.user_id)).toContain(member.userId);
    expect(memAfterConvert.rows.map((r) => r.user_id)).not.toContain(guest.userId);

    // 2. Archive a public channel, add a new member while archived, then unarchive -> new member added
    const pubRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${wsId}/channels`,
      headers: authed(admin.token, true),
      payload: { name: "seasonal", type: "public" },
    });
    const seasonalId = pubRes.json().channel.id as string;

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/workspaces/${wsId}/channels/${seasonalId}/archive`,
          headers: authed(admin.token),
        })
      ).statusCode,
    ).toBe(200);

    const lateMember = await createTestUser("late3@acme.com", "Late3");
    await adminPool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role, is_guest)
       VALUES ($1, $2, 'member', false)`,
      [wsId, lateMember.userId],
    );

    expect(
      (
        await app.inject({
          method: "POST",
          url: `/api/v1/workspaces/${wsId}/channels/${seasonalId}/unarchive`,
          headers: authed(admin.token),
        })
      ).statusCode,
    ).toBe(200);

    const memAfterUnarchive = await adminPool.query<{ user_id: string }>(
      `SELECT user_id FROM channel_members WHERE channel_id = $1`,
      [seasonalId],
    );
    expect(memAfterUnarchive.rows.map((r) => r.user_id)).toContain(lateMember.userId);
  });

  it("hides locked team channels & empty categories per team, while admin & superadmin get all team channels + private-without-team isolation", async () => {
    const boss = await createTestUser("boss@acme.com", "Boss", true);
    const techUser = await createTestUser("tech@acme.com", "Tech");
    const salesUser = await createTestUser("sales@acme.com", "Sales");
    const genUser = await createTestUser("gen@acme.com", "Gen");
    const adminUser = await createTestUser("adm@acme.com", "Adm");

    // Bootstrap default server by redeeming superadmin team code
    const redeemBoss = await app.inject({
      method: "POST",
      url: "/api/v1/team-codes/redeem",
      headers: authed(boss.token, true),
      payload: { code: "Super-Secret-2026" },
    });
    expect(redeemBoss.statusCode).toBe(200);

    // Redeem tech, sales, general codes
    for (const [u, code] of [
      [techUser, "Tech-Code-2026"],
      [salesUser, "Sales-Code-2026"],
      [genUser, "General-Code-2026"],
      [adminUser, "Tech-Code-2026"],
    ] as const) {
      const r = await app.inject({
        method: "POST",
        url: "/api/v1/team-codes/redeem",
        headers: authed(u.token, true),
        payload: { code },
      });
      expect(r.statusCode).toBe(200);
    }

    // Tech user: sees Tech, does NOT see sales-team or Sales category
    const techRes = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/channels`,
      headers: authed(techUser.token),
    });
    const techNames = (techRes.json().channels as Array<{ name: string }>).map((c) => c.name);
    const techCats = (techRes.json().categories as Array<{ name: string }>).map((c) => c.name);
    expect(techNames).toContain("techies");
    expect(techNames).not.toContain("sales-team");
    expect(techCats).toContain("Tech");
    expect(techCats).not.toContain("Sales");

    // Sales user: sees Sales, does NOT see techies or Tech category
    const salesRes = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/channels`,
      headers: authed(salesUser.token),
    });
    const salesNames = (salesRes.json().channels as Array<{ name: string }>).map((c) => c.name);
    const salesCats = (salesRes.json().categories as Array<{ name: string }>).map((c) => c.name);
    expect(salesNames).toContain("sales-team");
    expect(salesNames).not.toContain("techies");
    expect(salesCats).toContain("Sales");
    expect(salesCats).not.toContain("Tech");

    // General user: gets neither Tech nor Sales channels or categories
    const genRes = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/channels`,
      headers: authed(genUser.token),
    });
    const genNames = (genRes.json().channels as Array<{ name: string }>).map((c) => c.name);
    const genCats = (genRes.json().categories as Array<{ name: string }>).map((c) => c.name);
    expect(genNames).not.toContain("techies");
    expect(genNames).not.toContain("sales-team");
    expect(genCats).not.toContain("Tech");
    expect(genCats).not.toContain("Sales");

    // Boss creates a private channel WITHOUT a team
    const privNoTeamRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/channels`,
      headers: authed(boss.token, true),
      payload: { name: "exec-vault", type: "private" },
    });
    expect(privNoTeamRes.statusCode).toBe(201);
    const execVaultId = privNoTeamRes.json().channel.id as string;

    // Promote adminUser from member -> admin
    const promoteRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/members/${adminUser.userId}`,
      headers: authed(boss.token, true),
      payload: { role: "admin" },
    });
    expect(promoteRes.statusCode).toBe(200);

    // Admin now sees both techies and sales-team, can read & post, and does NOT see exec-vault
    const admRes = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/channels`,
      headers: authed(adminUser.token),
    });
    const admChannels = admRes.json().channels as Array<{ id: string; name: string }>;
    const admNames = admChannels.map((c) => c.name);
    expect(admNames).toContain("techies");
    expect(admNames).toContain("sales-team");
    expect(admNames).not.toContain("exec-vault");
    expect(admChannels.find((c) => c.id === execVaultId)).toBeUndefined();

    const salesTeamId = admChannels.find((c) => c.name === "sales-team")!.id;
    const admPostSales = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/channels/${salesTeamId}/messages`,
      headers: authed(adminUser.token, true),
      payload: { clientMsgId: crypto.randomUUID(), body: "admin checking in" },
    });
    expect(admPostSales.statusCode).toBe(201);

    // Leave channel endpoint no longer exists -> 404
    const leaveRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/channels/${salesTeamId}/leave`,
      headers: authed(adminUser.token),
    });
    expect(leaveRes.statusCode).toBe(404);

    // Changing an admin's team does NOT remove them from any team channel
    const changeTeamRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/members/${adminUser.userId}/team`,
      headers: authed(boss.token, true),
      payload: { team: "sales" },
    });
    expect(changeTeamRes.statusCode).toBe(200);
    const admAfterTeam = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/channels`,
      headers: authed(adminUser.token),
    });
    const admAfterNames = (admAfterTeam.json().channels as Array<{ name: string }>).map(
      (c) => c.name,
    );
    expect(admAfterNames).toContain("techies");
    expect(admAfterNames).toContain("sales-team");

    // Demoting admin -> member removes other teams' channels and keeps their own team's (sales)
    const demoteRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/members/${adminUser.userId}`,
      headers: authed(boss.token, true),
      payload: { role: "member" },
    });
    expect(demoteRes.statusCode).toBe(200);

    const demotedRes = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${DEFAULT_SERVER_ID}/channels`,
      headers: authed(adminUser.token),
    });
    const demotedNames = (demotedRes.json().channels as Array<{ name: string }>).map((c) => c.name);
    expect(demotedNames).toContain("sales-team");
    expect(demotedNames).not.toContain("techies");
  });

  it("migration 0049 is idempotent and backfills public + team channels accurately", async () => {
    const admin = await createTestUser("migadmin@acme.com", "MigAdmin");
    const member = await createTestUser("migmember@acme.com", "MigMember");
    const guest = await createTestUser("migguest@acme.com", "MigGuest");

    const wsId = crypto.randomUUID();
    const pubChId = crypto.randomUUID();
    const teamChId = crypto.randomUUID();
    const msgId = crypto.randomUUID();

    const client = await adminPool.connect();
    try {
      await client.query(`INSERT INTO workspaces (id, slug, name) VALUES ($1, $2, 'MigWs')`, [
        wsId,
        `mig-${crypto.randomUUID().slice(0, 8)}`,
      ]);
      await client.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role, is_guest)
         VALUES ($1, $2, 'admin', false), ($1, $3, 'member', false), ($1, $4, 'member', true)`,
        [wsId, admin.userId, member.userId, guest.userId],
      );
      await client.query(
        `INSERT INTO channels (id, workspace_id, type, name, created_by)
         VALUES ($1, $2, 'public', 'all-hands', $3)`,
        [pubChId, wsId, admin.userId],
      );
      await client.query(
        `INSERT INTO channels (id, workspace_id, type, name, team, created_by)
         VALUES ($1, $2, 'private', 'team-tech', 'tech', $3)`,
        [teamChId, wsId, admin.userId],
      );
      await client.query(
        `INSERT INTO messages (id, workspace_id, channel_id, seq, author_id, client_msg_id, kind, body)
         VALUES ($1, $2, $3, 1, $4, $5, 'user', 'hi')`,
        [msgId, wsId, pubChId, admin.userId, crypto.randomUUID()],
      );
      await client.query(`UPDATE channels SET last_seq = 1, last_message_id = $2 WHERE id = $1`, [
        pubChId,
        msgId,
      ]);

      const sql0049 = fs.readFileSync(
        path.resolve(__dirname, "../../drizzle/0049_backfill_public_and_team_channels.sql"),
        "utf8",
      );

      // Run twice to prove idempotency
      await client.query(sql0049);
      await client.query(sql0049);

      const pubMembers = await client.query<{
        user_id: string;
        last_read_message_id: string | null;
      }>(`SELECT user_id, last_read_message_id FROM channel_members WHERE channel_id = $1`, [
        pubChId,
      ]);
      const pubMap = new Map(pubMembers.rows.map((r) => [r.user_id, r.last_read_message_id]));
      expect(pubMap.get(admin.userId)).toBe(msgId);
      expect(pubMap.get(member.userId)).toBe(msgId);
      expect(pubMap.has(guest.userId)).toBe(false);

      const teamMembers = await client.query<{ user_id: string }>(
        `SELECT user_id FROM channel_members WHERE channel_id = $1`,
        [teamChId],
      );
      expect(teamMembers.rows.map((r) => r.user_id)).toEqual([admin.userId]);
    } finally {
      client.release();
    }
  });
});
