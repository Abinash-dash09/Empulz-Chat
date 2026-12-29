import crypto from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import pg from "pg";
import { Redis } from "ioredis";
import WebSocket from "ws";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { getConfig } from "../config.js";
import { signAccessToken } from "../auth/jwt.js";
import {
  getTestMigrationUrl,
  getTestRuntimeUrl,
  getTestValkeyUrl,
  setupTestDatabase,
} from "../db/test-setup.js";
import { createStorageService } from "../storage/storage-service.js";
import { withTenantContext } from "../security/rls-context.js";

const adminUrl = getTestMigrationUrl();
const runtimeUrl = getTestRuntimeUrl();
const testValkeyUrl = getTestValkeyUrl();

class WsTestClient {
  private readonly messages: Array<Record<string, unknown>> = [];
  private constructor(private readonly ws: WebSocket) {
    ws.on("message", (raw) => {
      try {
        this.messages.push(JSON.parse(raw.toString("utf8")) as Record<string, unknown>);
      } catch {
        // ignore
      }
    });
  }

  static async connect(wsUrl: string, origin: string): Promise<WsTestClient> {
    const ws = new WebSocket(wsUrl, { origin });
    await new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("error", reject);
    });
    return new WsTestClient(ws);
  }

  sendJson(payload: unknown): void {
    this.ws.send(JSON.stringify(payload));
  }

  async waitForMessage(
    predicate: (msg: Record<string, unknown>) => boolean,
    timeoutMs = 5_000,
  ): Promise<Record<string, unknown>> {
    const existing = this.messages.find(predicate);
    if (existing) return existing;
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Timed out waiting for WS message")),
        timeoutMs,
      );
      const onMsg = (raw: WebSocket.RawData) => {
        try {
          const parsed = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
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

describe("Channel Deletion Integration Tests (Migration 0048 + Restricted Runtime Role)", () => {
  let adminClient: pg.Client;
  let appPool: pg.Pool;
  let valkey: Redis;
  let app: FastifyInstance;
  let wsUrl: string;
  const baseConfig = getConfig();
  const config = { ...baseConfig, VALKEY_URL: testValkeyUrl };

  const deletedStorageKeys: string[] = [];
  const cancelledScheduledJobs: string[] = [];
  const cancelledReminderJobs: string[] = [];
  let shouldFailStorageDelete = false;

  beforeAll(async () => {
    await setupTestDatabase();

    adminClient = new pg.Client({ connectionString: adminUrl });
    await adminClient.connect();

    appPool = new pg.Pool({ connectionString: runtimeUrl, max: 10 });
    valkey = new Redis(config.VALKEY_URL);

    const baseStorage = createStorageService({ config, valkey });
    const wrappedStorage = {
      ...baseStorage,
      async deleteObject(key: string) {
        deletedStorageKeys.push(key);
        if (shouldFailStorageDelete) {
          throw new Error("Simulated storage outage");
        }
        await baseStorage.deleteObject?.(key);
      },
    };

    app = await buildApp(
      {
        db: appPool,
        valkey,
        config,
        storageService: wrappedStorage,
        scheduledMessageDispatcher: {
          enqueue: async () => {},
          cancel: async (scheduledId: string) => {
            cancelledScheduledJobs.push(scheduledId);
          },
          close: async () => {},
        },
        reminderDispatcher: {
          enqueueDelayed: async () => "rem-job",
          cancelJob: async (jobId: string) => {
            cancelledReminderJobs.push(jobId);
          },
          close: async () => {},
        },
      },
      { logger: false },
    );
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
    deletedStorageKeys.length = 0;
    cancelledScheduledJobs.length = 0;
    cancelledReminderJobs.length = 0;
    shouldFailStorageDelete = false;
    await adminClient.query(
      "TRUNCATE workspaces, users, workspace_members, audit_logs, sessions, workspace_invites, channels, channel_members, messages, attachments, scheduled_messages, message_reminders CASCADE",
    );
  });

  function authed(token?: string, hasBody = false) {
    return {
      origin: config.WEB_ORIGIN,
      ...(hasBody ? { "content-type": "application/json" } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
  }

  async function createTestUser(email: string, displayName = "Test User") {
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
    return { userId, sessionId, token };
  }

  it("enforces zero direct DELETE grants on channels/messages for empulz_app and rejects members/protected/wrong name", async () => {
    const privRes = await adminClient.query<{ has_ch_del: boolean; has_msg_del: boolean }>(
      `SELECT
         has_table_privilege('empulz_app', 'channels', 'DELETE') AS has_ch_del,
         has_table_privilege('empulz_app', 'messages', 'DELETE') AS has_msg_del`,
    );
    expect(privRes.rows[0]).toEqual({ has_ch_del: false, has_msg_del: false });

    const owner = await createTestUser("owner@example.com", "Owner");
    const member = await createTestUser("member@example.com", "Member");
    await adminClient.query(`UPDATE users SET is_super_admin = (id = $1)`, [owner.userId]);

    const wsRes = await app.inject({
      method: "POST",
      url: "/api/v1/workspaces",
      headers: authed(owner.token, true),
      payload: { name: "Delete Test WS" },
    });
    const workspaceId = wsRes.json().workspace.id as string;

    await adminClient.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`,
      [workspaceId, member.userId],
    );

    const chListRes = await app.inject({
      method: "GET",
      url: `/api/v1/workspaces/${workspaceId}/channels`,
      headers: authed(owner.token),
    });
    const generalId = (chListRes.json().channels as Array<{ id: string; name: string }>).find(
      (c) => c.name === "general",
    )!.id;

    const createChRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels`,
      headers: authed(owner.token, true),
      payload: { name: "ephemeral-room", type: "public" },
    });
    const roomId = createChRes.json().channel.id as string;

    // Member cannot delete -> 403
    const memberDel = await app.inject({
      method: "DELETE",
      url: `/api/v1/workspaces/${workspaceId}/channels/${roomId}`,
      headers: authed(member.token, true),
      payload: { name: "ephemeral-room" },
    });
    expect(memberDel.statusCode).toBe(403);

    // Calling SECURITY DEFINER fn directly as member under empulz_app also fails
    await expect(
      withTenantContext(appPool, { workspaceId, userId: member.userId }, async (_tx, client) => {
        await client.query(`SELECT delete_channel_as_admin($1, $2)`, [workspaceId, roomId]);
      }),
    ).rejects.toThrow();

    // #general cannot be deleted -> 400
    const genDel = await app.inject({
      method: "DELETE",
      url: `/api/v1/workspaces/${workspaceId}/channels/${generalId}`,
      headers: authed(owner.token, true),
      payload: { name: "general" },
    });
    expect(genDel.statusCode).toBe(400);

    // Wrong confirmation name -> 400
    const mismatchDel = await app.inject({
      method: "DELETE",
      url: `/api/v1/workspaces/${workspaceId}/channels/${roomId}`,
      headers: authed(owner.token, true),
      payload: { name: "wrong-name" },
    });
    expect(mismatchDel.statusCode).toBe(400);
  });

  it("deletes channel via SECURITY DEFINER fn, removes storage objects cleanly, cancels pending jobs, writes audit log, and broadcasts channel.deleted", async () => {
    const owner = await createTestUser("owner2@example.com", "Owner Two");
    const member = await createTestUser("member2@example.com", "Member Two");
    await adminClient.query(`UPDATE users SET is_super_admin = (id = $1)`, [owner.userId]);

    const wsRes = await app.inject({
      method: "POST",
      url: "/api/v1/workspaces",
      headers: authed(owner.token, true),
      payload: { name: "Full Delete WS" },
    });
    const workspaceId = wsRes.json().workspace.id as string;

    await adminClient.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`,
      [workspaceId, member.userId],
    );

    const createChRes = await app.inject({
      method: "POST",
      url: `/api/v1/workspaces/${workspaceId}/channels`,
      headers: authed(owner.token, true),
      payload: { name: "temp-project", type: "public" },
    });
    const roomId = createChRes.json().channel.id as string;

    // Seed message, attachment + thumbnail, pending scheduled message, and pending reminder
    const msgId = crypto.randomUUID();
    await adminClient.query(
      `INSERT INTO messages (id, workspace_id, channel_id, author_id, client_msg_id, body, seq)
       VALUES ($1, $2, $3, $4, $5, 'hello file', 2)`,
      [msgId, workspaceId, roomId, owner.userId, crypto.randomUUID()],
    );
    await adminClient.query(
      `INSERT INTO attachments (id, workspace_id, message_id, uploader_id, storage_key, thumbnail_storage_key, file_name, file_size, mime_type, status)
       VALUES ($1, $2, $3, $4, 'key-file-1', 'key-thumb-1', 'photo.png', 100, 'image/png', 'ready')`,
      [crypto.randomUUID(), workspaceId, msgId, owner.userId],
    );
    const schedId = crypto.randomUUID();
    await adminClient.query(
      `INSERT INTO scheduled_messages (id, workspace_id, channel_id, user_id, body, scheduled_for, status)
       VALUES ($1, $2, $3, $4, 'future', NOW() + interval '1 hour', 'pending')`,
      [schedId, workspaceId, roomId, owner.userId],
    );
    await adminClient.query(
      `INSERT INTO message_reminders (id, workspace_id, user_id, message_id, due_at, status, bullmq_job_id)
       VALUES ($1, $2, $3, $4, NOW() + interval '1 hour', 'pending', 'rem-job-1')`,
      [crypto.randomUUID(), workspaceId, owner.userId, msgId],
    );

    // Connect member WS to observe live channel.deleted
    const ticketRes = await app.inject({
      method: "POST",
      url: "/api/v1/auth/ws-ticket",
      headers: authed(member.token),
    });
    const wsClient = await WsTestClient.connect(wsUrl, config.WEB_ORIGIN);
    try {
      wsClient.sendJson({ v: 1, type: "auth", ticket: ticketRes.json().ticket });
      await wsClient.waitForMessage((m) => m.type === "authed");
      wsClient.sendJson({ v: 1, type: "subscribe", workspaceId });
      await wsClient.waitForMessage((m) => m.type === "subscribed");

      // Even if storage deletion throws, deleteChannel must succeed!
      shouldFailStorageDelete = true;
      const delRes = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${workspaceId}/channels/${roomId}`,
        headers: authed(owner.token, true),
        payload: { name: "temp-project" },
      });
      expect(delRes.statusCode).toBe(204);

      expect(deletedStorageKeys).toEqual(["key-file-1", "key-thumb-1"]);
      expect(cancelledScheduledJobs).toEqual([schedId]);
      expect(cancelledReminderJobs).toEqual(["rem-job-1"]);

      const wsEvt = await wsClient.waitForMessage(
        (m) => m.type === "channel.deleted" && m.channelId === roomId,
      );
      expect(wsEvt.data).toMatchObject({ channelId: roomId, name: "temp-project" });

      const chCheck = await adminClient.query(`SELECT id FROM channels WHERE id = $1`, [roomId]);
      expect(chCheck.rows).toHaveLength(0);

      const auditCheck = await adminClient.query<{
        action: string;
        metadata: Record<string, unknown>;
      }>(
        `SELECT action, metadata FROM audit_logs WHERE workspace_id = $1 AND action = 'channel.deleted'`,
        [workspaceId],
      );
      expect(auditCheck.rows).toHaveLength(1);
      expect(auditCheck.rows[0]!.metadata).toMatchObject({
        channelId: roomId,
        channelName: "temp-project",
        deletedBy: owner.userId,
      });
    } finally {
      wsClient.close();
    }
  });

  it("removes original and thumbnail files from default local storage when storageService is not injected", async () => {
    const fs = await import("node:fs/promises");
    const os = await import("node:os");
    const path = await import("node:path");
    const tempStorageDir = await fs.mkdtemp(path.join(os.tmpdir(), "empulz-ch-del-"));
    const localConfig = { ...config, STORAGE_DRIVER: "local" as const };
    const defaultStorage = createStorageService({
      config: localConfig,
      storageDir: tempStorageDir,
      valkey,
    });
    const customApp = await buildApp(
      {
        db: appPool,
        valkey,
        config: { ...localConfig },
        storageDir: tempStorageDir,
      },
      { logger: false },
    );
    await customApp.ready();

    try {
      const owner = await createTestUser("real-storage@example.com", "Real Storage Owner");
      await adminClient.query(`UPDATE users SET is_super_admin = (id = $1)`, [owner.userId]);

      const wsRes = await customApp.inject({
        method: "POST",
        url: "/api/v1/workspaces",
        headers: authed(owner.token, true),
        payload: { name: "Real Storage WS" },
      });
      const workspaceId = wsRes.json().workspace.id as string;

      const chRes = await customApp.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/channels`,
        headers: authed(owner.token, true),
        payload: { name: "files-room", type: "public" },
      });
      const roomId = chRes.json().channel.id as string;

      const origKey = `${workspaceId}--orig1--photo.png`;
      const thumbKey = `${workspaceId}--thumb1--photo.webp`;
      await defaultStorage.writeObject!({
        storageKey: origKey,
        body: Buffer.from("original-bytes"),
        mimeType: "image/png",
        fileName: "photo.png",
      });
      await defaultStorage.writeObject!({
        storageKey: thumbKey,
        body: Buffer.from("thumb-bytes"),
        mimeType: "image/webp",
        fileName: "photo.webp",
      });

      const msgId = crypto.randomUUID();
      await adminClient.query(
        `INSERT INTO messages (id, workspace_id, channel_id, author_id, client_msg_id, body, seq)
         VALUES ($1, $2, $3, $4, $5, 'with files', 2)`,
        [msgId, workspaceId, roomId, owner.userId, crypto.randomUUID()],
      );
      await adminClient.query(
        `INSERT INTO attachments (id, workspace_id, message_id, uploader_id, storage_key, thumbnail_storage_key, file_name, file_size, mime_type, status)
         VALUES ($1, $2, $3, $4, $5, $6, 'photo.png', 14, 'image/png', 'ready')`,
        [crypto.randomUUID(), workspaceId, msgId, owner.userId, origKey, thumbKey],
      );

      expect(await defaultStorage.fileExists(origKey)).toBe(true);
      expect(await defaultStorage.fileExists(thumbKey)).toBe(true);

      const delRes = await customApp.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${workspaceId}/channels/${roomId}`,
        headers: authed(owner.token, true),
        payload: { name: "files-room" },
      });
      expect(delRes.statusCode).toBe(204);

      expect(await defaultStorage.fileExists(origKey)).toBe(false);
      expect(await defaultStorage.fileExists(thumbKey)).toBe(false);
    } finally {
      await customApp.close();
      await fs.rm(tempStorageDir, { recursive: true, force: true });
    }
  });
});
