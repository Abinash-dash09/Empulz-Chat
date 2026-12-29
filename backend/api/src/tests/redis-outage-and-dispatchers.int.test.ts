import crypto from "node:crypto";
import net from "node:net";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pg from "pg";
import WebSocket from "ws";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { getConfig } from "../config.js";
import { createBullMqEmailDispatcher } from "../auth/email-queue.js";
import { createBullMqDataExportDispatcher } from "../auth/export-queue.js";
import { createBullMqReminderDispatcher } from "../messages/reminder-queue.js";
import { createBullMqScheduledMessageDispatcher } from "../messages/scheduled-queue.js";
import { createBullMqUnfurlDispatcher } from "../integrations/unfurl-queue.js";
import { createBullMqPushDispatcher } from "../push/push-queue.js";
import { createBullMqMediaDispatcher } from "../storage/media-queue.js";
import { createBullMqWorkspaceExportDispatcher } from "../workspaces/export-queue.js";
import { createBullMqCalendarSyncScheduler } from "../integrations/google-sync.js";
import { createValkeyClient } from "../realtime/valkey.js";
import {
  getTestMigrationUrl,
  getTestRuntimeUrl,
  getTestValkeyUrl,
  setupTestDatabase,
} from "../db/test-setup.js";

function createFlakyRedisProxy(targetHost: string, targetPort: number) {
  const sockets = new Set<net.Socket>();
  let server: net.Server | null = null;
  let boundPort = 0;

  const start = async (): Promise<number> => {
    if (server) return boundPort;
    server = net.createServer((clientSocket) => {
      const upstream = net.connect(targetPort, targetHost);
      sockets.add(clientSocket);
      sockets.add(upstream);

      clientSocket.pipe(upstream);
      upstream.pipe(clientSocket);

      const cleanup = () => {
        sockets.delete(clientSocket);
        sockets.delete(upstream);
        clientSocket.destroy();
        upstream.destroy();
      };
      clientSocket.on("error", cleanup);
      upstream.on("error", cleanup);
      clientSocket.on("close", cleanup);
      upstream.on("close", cleanup);
    });

    await new Promise<void>((resolve, reject) => {
      server!.once("error", reject);
      server!.listen(boundPort, "127.0.0.1", () => {
        const addr = server!.address();
        if (addr && typeof addr === "object") {
          boundPort = addr.port;
        }
        resolve();
      });
    });
    return boundPort;
  };

  const stop = async (): Promise<void> => {
    for (const s of sockets) {
      s.destroy();
    }
    sockets.clear();
    if (server) {
      const s = server;
      server = null;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  };

  return { start, stop };
}

describe("BullMQ dispatchers against real Valkey + Redis outage resilience", () => {
  let adminUrl: string;
  let pool: pg.Pool;
  let valkeyUrl: string;

  beforeAll(async () => {
    await setupTestDatabase();
    adminUrl = getTestMigrationUrl();
    pool = new pg.Pool({ connectionString: getTestRuntimeUrl(), max: 5 });
    valkeyUrl = getTestValkeyUrl();
  });

  afterAll(async () => {
    await pool?.end();
  });

  beforeEach(async () => {
    const adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });
    try {
      await adminPool.query(
        "TRUNCATE users, workspaces, workspace_members, sessions, channels, channel_members, messages, attachments, message_reminders, scheduled_messages CASCADE",
      );
    } finally {
      await adminPool.end();
    }
  });

  it("enqueues jobs via every BullMQ dispatcher against real local Valkey without custom jobId ':' errors", async () => {
    const emailDispatcher = createBullMqEmailDispatcher(valkeyUrl);
    const dataExportDispatcher = createBullMqDataExportDispatcher(valkeyUrl);
    const reminderDispatcher = createBullMqReminderDispatcher(valkeyUrl);
    const scheduledDispatcher = createBullMqScheduledMessageDispatcher(valkeyUrl);
    const unfurlDispatcher = createBullMqUnfurlDispatcher(valkeyUrl);
    const pushDispatcher = createBullMqPushDispatcher(valkeyUrl);
    const mediaDispatcher = createBullMqMediaDispatcher(valkeyUrl);
    const wsExportDispatcher = createBullMqWorkspaceExportDispatcher(valkeyUrl);
    const calendarScheduler = createBullMqCalendarSyncScheduler(valkeyUrl);

    try {
      const id1 = crypto.randomUUID();
      const id2 = crypto.randomUUID();
      const id3 = crypto.randomUUID();

      await emailDispatcher.enqueue({
        type: "verify_email",
        email: "dispatcher-test@empulz.test",
        displayName: "Dispatcher Tester",
        token: "tok-123",
        verificationUrl: "http://localhost:5173/verify?token=abc",
      });

      await dataExportDispatcher.enqueue({
        jobId: id1,
        userId: id2,
      });

      const reminderJobId = await reminderDispatcher.enqueueDelayed(
        {
          reminderId: id1,
          workspaceId: id2,
          userId: id3,
          messageId: id1,
        },
        60_000,
      );
      expect(reminderJobId).toBe(`reminder-${id1}`);
      await reminderDispatcher.cancelJob(reminderJobId);

      await scheduledDispatcher.enqueue(
        {
          scheduledMessageId: id1,
          workspaceId: id2,
          channelId: id3,
          userId: id1,
        },
        60_000,
      );
      await scheduledDispatcher.cancel(id1);

      await unfurlDispatcher.enqueue({
        workspaceId: id1,
        channelId: id2,
        messageId: id3,
        authorId: id1,
        urls: ["https://github.com/octocat/Hello-World"],
      });
      await unfurlDispatcher.enqueueGDrive?.({
        workspaceId: id1,
        channelId: id2,
        messageId: id3,
        authorId: id1,
        urls: ["https://drive.google.com/file/d/abc/view"],
      });
      await unfurlDispatcher.enqueueGeneric?.({
        workspaceId: id1,
        channelId: id2,
        messageId: id3,
        authorId: id1,
        urls: ["https://example.com"],
      });

      await pushDispatcher.enqueue({
        type: "send_push",
        userId: id1,
        title: "Test",
        body: "Hello",
        data: { url: "/w/1/c/2", workspaceId: id1, channelId: id2, messageId: id3 },
      });

      await mediaDispatcher.enqueue({
        attachmentId: id1,
        workspaceId: id2,
        storageKey: "test/key.png",
        mimeType: "image/png",
      });

      await wsExportDispatcher.enqueue({
        exportId: id1,
        workspaceId: id2,
        requesterId: id3,
      });

      await calendarScheduler.scheduleMemberSync(id1, id2);
      await calendarScheduler.triggerImmediateSync?.(id1, id2);
      await calendarScheduler.unscheduleMemberSync(id1, id2);
    } finally {
      await Promise.all([
        emailDispatcher.close?.(),
        dataExportDispatcher.close?.(),
        reminderDispatcher.close?.(),
        scheduledDispatcher.close?.(),
        unfurlDispatcher.close?.(),
        pushDispatcher.close?.(),
        mediaDispatcher.close?.(),
        wsExportDispatcher.close?.(),
        calendarScheduler.close?.(),
      ]);
    }
  });

  it("handles Redis outage under 2s (rate-limit fallback, login/read/send, inline upload fallback, reminder error) and recovers live WS on reconnect", async () => {
    const parsedTarget = new URL(valkeyUrl);
    const proxy = createFlakyRedisProxy(parsedTarget.hostname, Number(parsedTarget.port || 6379));
    const proxyPort = await proxy.start();
    const proxyValkeyUrl = `redis://127.0.0.1:${proxyPort}`;

    const valkey = createValkeyClient(proxyValkeyUrl);
    valkey.on("error", () => {});
    const storageDir = await fsp.mkdtemp(path.join(os.tmpdir(), "empulz-outage-storage-"));
    const baseConfig = getConfig();
    const app = await buildApp({
      db: pool as unknown as Parameters<typeof buildApp>[0]["db"],
      valkey,
      storageDir,
      config: {
        ...baseConfig,
        AUTO_VERIFY_EMAIL: true,
        REDIS_ENABLED: true,
        VALKEY_URL: proxyValkeyUrl,
      },
    });

    const address = await app.listen({ port: 0, host: "127.0.0.1" });
    const wsUrl = address.replace("http://", "ws://") + "/ws";

    try {
      const email = `outage-${crypto.randomUUID()}@empulz.test`;
      const password = "StrongPassword!1234";
      const signup = await app.inject({
        method: "POST",
        url: "/api/v1/auth/signup",
        headers: { origin: baseConfig.WEB_ORIGIN },
        payload: { email, displayName: "Outage Tester", password },
      });
      expect(signup.statusCode).toBe(201);
      const { accessToken } = signup.json<{ accessToken: string }>();

      const adminPool = new pg.Pool({ connectionString: adminUrl, max: 1 });
      try {
        await adminPool.query(`UPDATE users SET is_super_admin = true WHERE email = $1`, [email]);
      } finally {
        await adminPool.end();
      }

      const wsCreate = await app.inject({
        method: "POST",
        url: "/api/v1/workspaces",
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: { name: "Outage WS" },
      });
      expect(wsCreate.statusCode).toBe(201);
      const workspaceId = wsCreate.json<{ workspace: { id: string } }>().workspace.id;

      const channelsRes = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${workspaceId}/channels`,
        headers: { authorization: `Bearer ${accessToken}` },
      });
      const channelId = channelsRes.json<{ channels: Array<{ id: string }> }>().channels[0]!.id;

      // Connect WS before outage
      const ticketRes = await app.inject({
        method: "POST",
        url: "/api/v1/auth/ws-ticket",
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
      });
      expect(ticketRes.statusCode).toBe(200);
      const { ticket } = ticketRes.json<{ ticket: string }>();

      const receivedPayloads: Array<{ type: string; data?: { body?: string } }> = [];
      const ws = new WebSocket(wsUrl, { headers: { origin: baseConfig.WEB_ORIGIN } });
      await new Promise<void>((resolve, reject) => {
        ws.on("error", reject);
        ws.on("open", () => {
          ws.send(JSON.stringify({ v: 1, type: "auth", ticket }));
        });
        ws.on("message", (raw) => {
          const parsed = JSON.parse(raw.toString()) as { type: string; data?: { body?: string } };
          receivedPayloads.push(parsed);
          if (parsed.type === "authed") {
            ws.send(
              JSON.stringify({
                v: 1,
                type: "subscribe",
                workspaceId,
              }),
            );
          } else if (parsed.type === "subscribed") {
            resolve();
          }
        });
      });

      // Verify live message works before outage
      const preOutageMsgRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: { body: "before-outage", clientMsgId: crypto.randomUUID() },
      });
      const preOutageMsgId = preOutageMsgRes.json<{ message: { id: string } }>().message.id;

      // Create a reminder before outage so we can test cancelling it while Redis is down
      const preReminderRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/messages/${preOutageMsgId}/remind`,
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: { dueAt: new Date(Date.now() + 120_000).toISOString() },
      });
      expect(preReminderRes.statusCode).toBe(201);
      const preReminderId = preReminderRes.json<{ reminder: { id: string } }>().reminder.id;
      await new Promise((r) => setTimeout(r, 150));
      expect(
        receivedPayloads.some(
          (p) => p.type === "message.created" && p.data?.body === "before-outage",
        ),
      ).toBe(true);

      // Presign attachment before outage, then complete it DURING outage to test mediaDispatcher->inline fallback
      const presignRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/attachments/presign`,
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: {
          fileName: "outage.txt",
          fileSize: 5,
          mimeType: "text/plain",
        },
      });
      expect(presignRes.statusCode).toBe(201);
      const { attachmentId, uploadUrl } = presignRes.json<{
        data: { attachmentId: string; uploadUrl: string };
      }>().data;

      const putRes = await app.inject({
        method: "PUT",
        url: new URL(uploadUrl, "http://localhost").pathname,
        headers: {
          authorization: `Bearer ${accessToken}`,
          origin: baseConfig.WEB_ORIGIN,
          "content-type": "text/plain",
        },
        payload: Buffer.from("hello"),
      });
      expect(putRes.statusCode).toBe(200);

      // Simulate Redis outage!
      await proxy.stop();

      // 1. Login succeeds in < 2s
      const loginStart = performance.now();
      const loginRes = await app.inject({
        method: "POST",
        url: "/api/v1/auth/login",
        headers: { origin: baseConfig.WEB_ORIGIN },
        payload: { email, password },
      });
      expect(loginRes.statusCode).toBe(200);
      expect(performance.now() - loginStart).toBeLessThan(2000);

      // 2. Reading messages succeeds in < 2s
      const readStart = performance.now();
      const readRes = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(readRes.statusCode).toBe(200);
      expect(performance.now() - readStart).toBeLessThan(2000);

      // 3. Sending message succeeds in < 2s (even with URL that triggers unfurlDispatcher)
      const sendStart = performance.now();
      const sendOutageRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: {
          body: "during-outage https://example.com",
          clientMsgId: crypto.randomUUID(),
        },
      });
      expect(sendOutageRes.statusCode).toBe(201);
      expect(performance.now() - sendStart).toBeLessThan(2000);
      const outageMsgId = sendOutageRes.json<{ message: { id: string } }>().message.id;

      // 4. Reminder creation during outage returns a clear 503 error and cancels the DB row (no pending row left under runtime role)
      const remRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/messages/${outageMsgId}/remind`,
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: {
          dueAt: new Date(Date.now() + 60_000).toISOString(),
        },
      });
      expect(remRes.statusCode).toBe(503);

      // Cancelling an existing reminder during Redis outage still returns 204 because DB is already updated
      const cancelOutageRes = await app.inject({
        method: "DELETE",
        url: `/api/v1/workspaces/${workspaceId}/reminders/${preReminderId}`,
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
      });
      expect(cancelOutageRes.statusCode).toBe(204);

      const listRemindersRes = await app.inject({
        method: "GET",
        url: `/api/v1/workspaces/${workspaceId}/reminders`,
        headers: { authorization: `Bearer ${accessToken}` },
      });
      expect(listRemindersRes.statusCode).toBe(200);
      expect(listRemindersRes.json<{ items: unknown[] }>().items).toEqual([]);

      // 5. Upload completion with Redis down falls back to inline processing (quarantine_status=clean)
      const completeRes = await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/attachments/${attachmentId}/complete`,
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: {},
      });
      expect(completeRes.statusCode).toBe(200);
      expect(
        completeRes.json<{ data: { attachment: { quarantineStatus: string } } }>().data.attachment
          .quarantineStatus,
      ).toBe("clean");

      // Bring Redis back up WITHOUT restarting the API!
      await proxy.start();
      // Wait for ioredis client + WS subscriber to reconnect and re-subscribe
      await new Promise<void>((resolve) => {
        const deadline = Date.now() + 8_000;
        const check = () => {
          if (valkey.status === "ready" || Date.now() > deadline) {
            resolve();
            return;
          }
          setTimeout(check, 100);
        };
        check();
      });
      await new Promise((r) => setTimeout(r, 400));

      // Send a message after Redis recovery -> live WS client must receive it without API restart
      await app.inject({
        method: "POST",
        url: `/api/v1/workspaces/${workspaceId}/channels/${channelId}/messages`,
        headers: { authorization: `Bearer ${accessToken}`, origin: baseConfig.WEB_ORIGIN },
        payload: { body: "after-recovery", clientMsgId: crypto.randomUUID() },
      });

      await new Promise<void>((resolve) => {
        const deadline = Date.now() + 3_000;
        const poll = () => {
          if (
            receivedPayloads.some(
              (p) => p.type === "message.created" && p.data?.body === "after-recovery",
            ) ||
            Date.now() > deadline
          ) {
            resolve();
            return;
          }
          setTimeout(poll, 50);
        };
        poll();
      });

      ws.close();
      expect(
        receivedPayloads.some(
          (p) => p.type === "message.created" && p.data?.body === "after-recovery",
        ),
      ).toBe(true);
    } finally {
      await app.close();
      valkey.disconnect();
      await proxy.stop();
      await fsp.rm(storageDir, { recursive: true, force: true });
    }
  }, 20_000);
});
