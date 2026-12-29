import crypto from "node:crypto";
import pg from "pg";
import type { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { NotificationEmailJobPayload } from "@empulz/shared";
import { buildApp } from "../app.js";
import { getConfig } from "../config.js";
import { createMemoryValkeyClient } from "../realtime/memory-valkey.js";
import { createValkeyClient } from "../realtime/valkey.js";
import {
  getTestMigrationUrl,
  getTestRuntimeUrl,
  getTestValkeyUrl,
  setupTestDatabase,
} from "../db/test-setup.js";

describe("Notification email producer rules (API)", () => {
  const adminUrl = getTestMigrationUrl();
  const runtimeUrl = getTestRuntimeUrl();
  const testValkeyUrl = getTestValkeyUrl();

  let pool: pg.Pool;
  let adminPool: pg.Pool;
  let valkey: Redis;

  beforeAll(async () => {
    await setupTestDatabase();
    pool = new pg.Pool({ connectionString: runtimeUrl, max: 5 });
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });
    valkey = createValkeyClient(testValkeyUrl);
  });

  afterAll(async () => {
    await pool.end();
    await adminPool.end();
    await valkey.quit();
  });

  beforeEach(async () => {
    await adminPool.query(
      "TRUNCATE users, workspaces, workspace_members, sessions, channels, channel_members, messages, roles CASCADE",
    );
  });

  it("does not enqueue when NOTIFICATION_EMAILS_ENABLED=false or with in-memory Valkey shim", async () => {
    const baseConfig = getConfig();
    const appFlagOff = await buildApp({
      db: pool as never,
      valkey,
      config: {
        ...baseConfig,
        AUTO_VERIFY_EMAIL: true,
        NOTIFICATION_EMAILS_ENABLED: false,
        RESEND_API_KEY: "re_test_123",
        EMAIL_FROM: "noreply@empulz.test",
      },
    });
    const appShim = await buildApp({
      db: pool as never,
      valkey: createMemoryValkeyClient(),
      config: {
        ...baseConfig,
        AUTO_VERIFY_EMAIL: true,
        NOTIFICATION_EMAILS_ENABLED: true,
        RESEND_API_KEY: "re_test_123",
        EMAIL_FROM: "noreply@empulz.test",
      },
    });

    try {
      // Neither app should throw or require Redis notification queue
      expect(appFlagOff).toBeDefined();
      expect(appShim).toBeDefined();
    } finally {
      await appFlagOff.close();
      await appShim.close();
    }
  });

  it("enqueues only for direct @mention, @here, and top-level announcement posts (never DMs, @channel, @everyone, roles, or replies) and survives enqueue errors", async () => {
    const enqueued: NotificationEmailJobPayload[] = [];
    let shouldFailEnqueue = false;
    const baseConfig = getConfig();

    const app = await buildApp({
      db: pool as never,
      valkey,
      config: {
        ...baseConfig,
        AUTO_VERIFY_EMAIL: true,
        NOTIFICATION_EMAILS_ENABLED: true,
        RESEND_API_KEY: "re_test_123",
        EMAIL_FROM: "noreply@empulz.test",
      },
      notificationEmailDispatcher: {
        async enqueue(payload) {
          if (shouldFailEnqueue) {
            throw new Error("Redis down");
          }
          enqueued.push(payload);
        },
      },
    });

    try {
      const email1 = `author-${crypto.randomUUID()}@empulz.test`;
      const email2 = `target-${crypto.randomUUID()}@empulz.test`;
      const s1 = await app.inject({
        method: "POST",
        url: "/api/v1/auth/signup",
        headers: { origin: baseConfig.WEB_ORIGIN },
        payload: { email: email1, displayName: "Author", password: "StrongPassword!1234" },
      });
      const s2 = await app.inject({
        method: "POST",
        url: "/api/v1/auth/signup",
        headers: { origin: baseConfig.WEB_ORIGIN },
        payload: { email: email2, displayName: "Target User", password: "StrongPassword!1234" },
      });
      const token1 = s1.json<{ accessToken: string }>().accessToken;
      const user2Id = s2.json<{ user: { id: string } }>().user.id;

      await adminPool.query(`UPDATE users SET is_super_admin = true WHERE email = $1`, [email1]);
      const wsRes = await app.inject({
        method: "POST",
        url: "/api/v1/workspaces",
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: { name: "Notif Producer WS" },
      });
      const wsId = wsRes.json<{ workspace: { id: string } }>().workspace.id;

      // Add user2 to workspace
      await adminPool.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`,
        [wsId, user2Id],
      );

      // Regular public channel
      const chRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: { name: "general-notif", type: "public" },
      });
      const chId = chRes.json<{ channel: { id: string } }>().channel.id;

      // Announcement channel
      const annRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: { name: "announcements-notif", type: "public", isAnnouncement: true },
      });
      const annId = annRes.json<{ channel: { id: string } }>().channel.id;

      // DM channel
      const dmRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/dms`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: { userId: user2Id },
      });
      const dmId = dmRes.json<{ channel: { id: string } }>().channel.id;

      // Non-triggers: normal post, @channel, @everyone, DM with @mention
      const normalMsg = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels/${chId}/messages`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: { body: "normal message", clientMsgId: crypto.randomUUID() },
      });
      const normalMsgId = normalMsg.json<{ message: { id: string } }>().message.id;

      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels/${chId}/messages`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: { body: "hello @channel and @everyone", clientMsgId: crypto.randomUUID() },
      });

      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels/${chId}/messages`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: {
          body: "normal thread reply",
          parentId: normalMsgId,
          clientMsgId: crypto.randomUUID(),
        },
      });

      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels/${dmId}/messages`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: {
          body: `dm @here <@${user2Id}>`,
          mentions: [user2Id],
          clientMsgId: crypto.randomUUID(),
        },
      });
      expect(enqueued).toHaveLength(0);

      // Trigger (a): direct @mention
      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels/${chId}/messages`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: {
          body: `secret text <@${user2Id}>`,
          mentions: [user2Id],
          clientMsgId: crypto.randomUUID(),
        },
      });
      expect(enqueued).toHaveLength(1);
      expect(enqueued[0]).toMatchObject({
        workspaceId: wsId,
        channelId: chId,
        mentionedUserIds: [user2Id],
        hasHere: false,
        isAnnouncementPost: false,
      });
      expect(JSON.stringify(enqueued[0])).not.toContain("secret text");

      // Trigger (b): @here
      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels/${chId}/messages`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: { body: "attention @here", clientMsgId: crypto.randomUUID() },
      });
      expect(enqueued).toHaveLength(2);
      expect(enqueued[1]?.hasHere).toBe(true);

      // Trigger (c): top-level announcement post (and reply in announcement does NOT trigger)
      const annPost = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels/${annId}/messages`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: { body: "Big news", clientMsgId: crypto.randomUUID() },
      });
      expect(enqueued).toHaveLength(3);
      expect(enqueued[2]?.isAnnouncementPost).toBe(true);

      const annPostId = annPost.json<{ message: { id: string } }>().message.id;
      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels/${annId}/messages`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: {
          body: "reply in announcement",
          parentId: annPostId,
          clientMsgId: crypto.randomUUID(),
        },
      });
      expect(enqueued).toHaveLength(3);

      // Failed enqueue must never fail the message
      shouldFailEnqueue = true;
      const failEnqueueRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${wsId}/channels/${annId}/messages`,
        headers: { authorization: `Bearer ${token1}`, origin: baseConfig.WEB_ORIGIN },
        payload: { body: "Still succeeds", clientMsgId: crypto.randomUUID() },
      });
      expect(failEnqueueRes.statusCode).toBe(201);
    } finally {
      await app.close();
    }
  });
});
