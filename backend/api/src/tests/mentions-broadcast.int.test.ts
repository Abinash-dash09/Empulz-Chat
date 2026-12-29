import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import pg from "pg";
import { Redis } from "ioredis";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { getConfig } from "../config.js";
import { signAccessToken } from "../auth/jwt.js";
import { presenceKey } from "../realtime/presence.js";
import {
  getTestMigrationUrl,
  getTestRuntimeUrl,
  getTestValkeyUrl,
  setupTestDatabase,
} from "../db/test-setup.js";

const adminUrl = getTestMigrationUrl();
const runtimeUrl = getTestRuntimeUrl();
const testValkeyUrl = getTestValkeyUrl();

class WsTestClient {
  readonly messages: Array<Record<string, unknown>> = [];

  constructor(readonly ws: WebSocket) {
    ws.on("message", (raw) => {
      try {
        this.messages.push(JSON.parse(raw.toString()) as Record<string, unknown>);
      } catch {
        // ignore
      }
    });
  }

  static connect(url: string, origin: string): Promise<WsTestClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { headers: { Origin: origin } });
      const client = new WsTestClient(ws);
      ws.once("open", () => resolve(client));
      ws.once("error", (err) => reject(err));
    });
  }

  sendJson(payload: unknown): void {
    this.ws.send(JSON.stringify(payload));
  }

  waitForMessage(
    predicate: (msg: Record<string, unknown>) => boolean,
    timeoutMs = 2500,
  ): Promise<Record<string, unknown>> {
    const existing = this.messages.find(predicate);
    if (existing) return Promise.resolve(existing);

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ws.off("message", onMsg);
        reject(
          new Error(`Timed out waiting for WS message. Received: ${JSON.stringify(this.messages)}`),
        );
      }, timeoutMs);

      const onMsg = (raw: WebSocket.RawData) => {
        try {
          const parsed = JSON.parse(raw.toString()) as Record<string, unknown>;
          if (predicate(parsed)) {
            clearTimeout(timer);
            this.ws.off("message", onMsg);
            resolve(parsed);
          }
        } catch {
          // ignore
        }
      };

      this.ws.on("message", onMsg);
    });
  }

  close(): void {
    if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
      this.ws.close();
    }
  }
}

describe("User Mentions & Broadcast Mentions Integration Tests (Phase 3.3)", () => {
  let adminClient: pg.Client;
  let appPool: pg.Pool;
  let valkey: Redis;
  let app: FastifyInstance;
  let wsUrl: string;
  const baseConfig = getConfig();
  const config = { ...baseConfig, VALKEY_URL: testValkeyUrl };

  beforeAll(async () => {
    await setupTestDatabase();

    adminClient = new pg.Client({ connectionString: adminUrl });
    await adminClient.connect();

    appPool = new pg.Pool({ connectionString: runtimeUrl, max: 12 });
    valkey = new Redis(config.VALKEY_URL);

    app = await buildApp({ db: appPool, valkey, config }, { logger: false });
    const addr = await app.listen({ port: 0, host: "127.0.0.1" });
    wsUrl = addr.replace(/^http/, "ws") + "/ws";
  });

  afterAll(async () => {
    await app.close();
    await valkey.quit();
    await appPool.end();
    await adminClient.end();
  });

  beforeEach(async () => {
    await adminClient.query(
      "TRUNCATE workspaces, users, workspace_members, audit_logs, sessions, workspace_invites, channels, channel_members, messages CASCADE",
    );
    const presenceKeys = await valkey.keys("presence:u:*");
    if (presenceKeys.length > 0) {
      await valkey.del(...presenceKeys);
    }
  });

  function authed(token?: string, hasBody = false) {
    return {
      origin: config.WEB_ORIGIN,
      ...(hasBody ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
  }

  async function createTestUser(email: string, displayName: string) {
    const userId = crypto.randomUUID();
    const sessionId = crypto.randomUUID();

    await adminClient.query(
      `INSERT INTO users (id, email, display_name, email_verified_at, created_at)
       VALUES ($1, $2, $3, now(), now())`,
      [userId, email, displayName],
    );

    const expiresAt = new Date(Date.now() + 30 * 86400000);
    await adminClient.query(
      `INSERT INTO sessions (id, user_id, refresh_token_hash, expires_at, created_at)
       VALUES ($1, $2, $3, $4, now())`,
      [sessionId, userId, crypto.randomBytes(32).toString("hex"), expiresAt],
    );

    const token = await signAccessToken({ userId, sessionId }, config.JWT_ACCESS_SECRET);
    return { userId, sessionId, token, email, displayName };
  }

  async function setupWorkspaceAndChannel() {
    const alice = await createTestUser("alice@example.com", "Alice Owner");
    const bob = await createTestUser("bob@example.com", "Bob Builder");
    const charlie = await createTestUser("charlie@example.com", "Charlie Ops");
    await adminClient.query(`UPDATE users SET is_super_admin = (id = $1)`, [alice.userId]);

    const wsRes = await app.inject({
      method: "POST",
      url: "/api/v1/workspaces",
      headers: authed(alice.token, true),
      payload: { name: "Mentions Acme" },
    });
    expect(wsRes.statusCode).toBe(201);
    const workspaceId = wsRes.json().workspace.id as string;

    for (const member of [bob, charlie]) {
      await adminClient.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
         VALUES ($1, $2, 'member', now())`,
        [workspaceId, member.userId],
      );
    }

    const chRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels`,
      headers: authed(alice.token, true),
      payload: { name: "deployments", type: "public" },
    });
    expect(chRes.statusCode).toBe(201);
    const channelId = chRes.json().channel.id as string;

    for (const member of [bob, charlie]) {
      const joinRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/join`,
        headers: authed(member.token),
      });
      expect(joinRes.statusCode).toBe(200);
    }

    return { alice, bob, charlie, workspaceId, channelId };
  }

  async function getMentionCounts(channelId: string): Promise<Map<string, number>> {
    const res = await adminClient.query<{ user_id: string; unread_mention_count: number }>(
      `SELECT user_id, unread_mention_count
         FROM channel_members
        WHERE channel_id = $1`,
      [channelId],
    );
    return new Map(res.rows.map((r) => [r.user_id, Number(r.unread_mention_count)]));
  }

  it("increments unread_mention_count only for mentioned users and includes parsedMentions on normal mentions", async () => {
    const { alice, bob, charlie, workspaceId, channelId } = await setupWorkspaceAndChannel();

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
      headers: authed(alice.token, true),
      payload: {
        clientMsgId: crypto.randomUUID(),
        body: "Hey @Bob Builder, please check the build logs",
        mentions: [bob.userId],
      },
    });
    expect(res.statusCode).toBe(201);
    const msg = res.json().message as Record<string, unknown>;
    expect(msg.mentions).toEqual([bob.userId]);
    expect(msg.specialMentions).toEqual([]);
    expect(msg.parsedMentions).toEqual([{ type: "user", id: bob.userId, name: "Bob Builder" }]);

    const counts = await getMentionCounts(channelId);
    expect(counts.get(alice.userId)).toBe(0);
    expect(counts.get(bob.userId)).toBe(1);
    expect(counts.get(charlie.userId)).toBe(0);
  });

  it("treats @channel and @everyone as plain text (no unread_mention_count, no broadcast specialMentions) while keeping direct @mentions", async () => {
    const { alice, bob, charlie, workspaceId, channelId } = await setupWorkspaceAndChannel();

    const ticketRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/ws-ticket",
      headers: authed(bob.token),
    });
    const wsClient = await WsTestClient.connect(wsUrl, config.WEB_ORIGIN);

    try {
      wsClient.sendJson({ v: 1, type: "auth", ticket: ticketRes.json().ticket });
      await wsClient.waitForMessage((m) => m.type === "authed");
      wsClient.sendJson({ v: 1, type: "subscribe", workspaceId });
      await wsClient.waitForMessage((m) => m.type === "subscribed");

      // Post combining @Bob Builder + @channel + @everyone: only Bob gets +1 from direct mention
      const res = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
        headers: authed(alice.token, true),
        payload: {
          clientMsgId: crypto.randomUUID(),
          body: "Heads up @channel @everyone — @Bob Builder is shipping v2",
          mentions: [bob.userId],
        },
      });
      expect(res.statusCode).toBe(201);
      const created = res.json().message as Record<string, unknown>;
      expect(created.mentions).toEqual([bob.userId]);
      expect(created.specialMentions).toEqual([]);
      expect(created.parsedMentions).toEqual([
        { type: "user", id: bob.userId, name: "Bob Builder" },
      ]);

      const wsEvt = await wsClient.waitForMessage(
        (m) => m.type === "message.created" && m.channelId === channelId,
      );
      expect(wsEvt.data).toMatchObject({
        id: created.id,
        mentions: [bob.userId],
        specialMentions: [],
        parsedMentions: [{ type: "user", id: bob.userId, name: "Bob Builder" }],
      });

      const counts = await getMentionCounts(channelId);
      expect(counts.get(alice.userId)).toBe(0);
      expect(counts.get(bob.userId)).toBe(1);
      expect(counts.get(charlie.userId)).toBe(0);
    } finally {
      wsClient.close();
    }
  });

  it("increments unread_mention_count ONLY for currently online channel members on @here", async () => {
    const { alice, bob, charlie, workspaceId, channelId } = await setupWorkspaceAndChannel();

    // Also add an expired-presence member Dave
    const dave = await createTestUser("dave@example.com", "Dave Idle");
    await adminClient.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role, joined_at)
       VALUES ($1, $2, 'member', now())`,
      [workspaceId, dave.userId],
    );
    const joinDave = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/join`,
      headers: authed(dave.token),
    });
    expect(joinDave.statusCode).toBe(200);

    // Bob is actively online in Valkey presence; Charlie has no key; Dave has an expired member score
    const now = Date.now();
    await valkey.zadd(presenceKey(bob.userId), now + 60_000, "conn-bob-active");
    await valkey.zadd(presenceKey(dave.userId), now - 10_000, "conn-dave-stale");

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
      headers: authed(alice.token, true),
      payload: {
        clientMsgId: crypto.randomUUID(),
        body: "@here anyone available to pair on tests?",
      },
    });
    expect(res.statusCode).toBe(201);
    const msg = res.json().message as Record<string, unknown>;
    expect(msg.mentions).toEqual([]);
    expect(msg.specialMentions).toEqual(["here"]);
    expect(msg.parsedMentions).toEqual([{ type: "broadcast", handle: "here" }]);

    const counts = await getMentionCounts(channelId);
    expect(counts.get(alice.userId)).toBe(0);
    expect(counts.get(bob.userId)).toBe(1);
    expect(counts.get(charlie.userId)).toBe(0);
    expect(counts.get(dave.userId)).toBe(0);

    // Reloading via GET messages preserves parsedMentions and specialMentions
    const listRes = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
      headers: authed(bob.token),
    });
    expect(listRes.statusCode).toBe(200);
    const listedMsg = (listRes.json().messages as Array<Record<string, unknown>>).find(
      (m) => m.id === msg.id,
    );
    expect(listedMsg?.specialMentions).toEqual(["here"]);
    expect(listedMsg?.parsedMentions).toEqual([{ type: "broadcast", handle: "here" }]);
  });

  it("resolves <#channelId> links per viewer, hides private channel names from non-members, updates on rename, and adds zero unread mentions", async () => {
    const { alice, bob, charlie, workspaceId, channelId } = await setupWorkspaceAndChannel();

    // Create an extra public channel and a private channel (Bob & Charlie are NOT members of privateCh)
    const pubRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels`,
      headers: authed(alice.token, true),
      payload: { name: "announcements", type: "public" },
    });
    expect(pubRes.statusCode).toBe(201);
    const pubChId = pubRes.json().channel.id as string;

    const privRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels`,
      headers: authed(alice.token, true),
      payload: { name: "secret-ops", type: "private" },
    });
    expect(privRes.statusCode).toBe(201);
    const privChId = privRes.json().channel.id as string;

    const missingChId = crypto.randomUUID();
    const postRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
      headers: authed(alice.token, true),
      payload: {
        clientMsgId: crypto.randomUUID(),
        body: `See <#${pubChId}> and <#${privChId}> and <#${missingChId}>`,
      },
    });
    expect(postRes.statusCode).toBe(201);
    const msgId = postRes.json().message.id as string;

    // Channel links must not increment unread_mention_count
    const counts = await getMentionCounts(channelId);
    expect(counts.get(alice.userId)).toBe(0);
    expect(counts.get(bob.userId)).toBe(0);
    expect(counts.get(charlie.userId)).toBe(0);

    // Alice (member of private channel) sees real names for both public and private
    const aliceList = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
      headers: authed(alice.token),
    });
    expect(aliceList.statusCode).toBe(200);
    const aliceMsg = (aliceList.json().messages as Array<Record<string, unknown>>).find(
      (m) => m.id === msgId,
    );
    expect(aliceMsg?.channelLinks).toEqual([
      { id: pubChId, name: "announcements", accessible: true },
      { id: privChId, name: "secret-ops", accessible: true },
      { id: missingChId, name: null, accessible: false },
    ]);

    // Charlie (NOT a member of private channel) NEVER receives "secret-ops"
    const charlieList = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
      headers: authed(charlie.token),
    });
    expect(charlieList.statusCode).toBe(200);
    const charlieListText = charlieList.body;
    expect(charlieListText).not.toContain("secret-ops");
    const charlieMsg = (charlieList.json().messages as Array<Record<string, unknown>>).find(
      (m) => m.id === msgId,
    );
    expect(charlieMsg?.channelLinks).toEqual([
      { id: pubChId, name: "announcements", accessible: true },
      { id: privChId, name: null, accessible: false },
      { id: missingChId, name: null, accessible: false },
    ]);

    // Also verify Search does not leak private channel name to Charlie
    const searchRes = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${workspaceId}/messages/search?q=See`,
      headers: authed(charlie.token),
    });
    expect(searchRes.statusCode).toBe(200);
    expect(searchRes.body).not.toContain("secret-ops");

    // Rename public channel -> subsequent reads immediately reflect the new name
    const renameRes = await app.inject({
      method: "PATCH",
      url: `/api/v1/workspaces/${workspaceId}/channels/${pubChId}`,
      headers: authed(alice.token, true),
      payload: { name: "company-news" },
    });
    expect(renameRes.statusCode).toBe(200);

    const afterRename = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
      headers: authed(charlie.token),
    });
    const renamedMsg = (afterRename.json().messages as Array<Record<string, unknown>>).find(
      (m) => m.id === msgId,
    );
    expect(renamedMsg?.channelLinks).toEqual([
      { id: pubChId, name: "company-news", accessible: true },
      { id: privChId, name: null, accessible: false },
      { id: missingChId, name: null, accessible: false },
    ]);
  });

  it("formats push notification excerpt with #name/#private-channel and user names before truncating", async () => {
    const { alice, bob, workspaceId, channelId } = await setupWorkspaceAndChannel();

    const pubRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels`,
      headers: authed(alice.token, true),
      payload: { name: "releases", type: "public" },
    });
    const pubChId = pubRes.json().channel.id as string;

    const privRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels`,
      headers: authed(alice.token, true),
      payload: { name: "secret-launch", type: "private" },
    });
    const privChId = privRes.json().channel.id as string;

    const enqueuedPush: Array<{ userId: string; body: string }> = [];
    const customApp = await buildApp(
      {
        config,
        db: appPool,
        valkey,
        pushDispatcher: {
          enqueue: async (job) => {
            enqueuedPush.push({ userId: job.userId, body: job.body });
          },
          close: async () => {},
        },
      },
      { logger: false },
    );
    await customApp.ready();

    try {
      const padding = "x".repeat(125);
      const res = await customApp.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
        headers: authed(alice.token, true),
        payload: {
          clientMsgId: crypto.randomUUID(),
          body: `Hey <@${bob.userId}> see <#${pubChId}> and <#${privChId}> ${padding}`,
          mentions: [bob.userId],
        },
      });
      expect(res.statusCode).toBe(201);

      expect(enqueuedPush).toHaveLength(1);
      const pushBody = enqueuedPush[0]!.body;
      expect(pushBody.length).toBeLessThanOrEqual(140);
      expect(pushBody).toContain("@Bob Builder");
      expect(pushBody).toContain("#releases");
      expect(pushBody).toContain("#private-channel");
      expect(pushBody).not.toContain("secret-launch");
      expect(pushBody).not.toContain(bob.userId);
      expect(pushBody).not.toContain(pubChId);
      expect(pushBody).not.toContain(privChId);
      expect(pushBody.endsWith("...")).toBe(true);
    } finally {
      await customApp.close();
    }
  });
});
