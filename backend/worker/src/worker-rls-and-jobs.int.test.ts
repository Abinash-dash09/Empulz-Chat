import crypto from "node:crypto";
import fsp from "node:fs/promises";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { Queue } from "bullmq";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DATA_EXPORT_QUEUE_NAME,
  EMAIL_DELIVERY_QUEUE_NAME,
  GDRIVE_UNFURL_QUEUE_NAME,
  GENERIC_UNFURL_QUEUE_NAME,
  GITHUB_UNFURL_QUEUE_NAME,
  GOOGLE_CALENDAR_SYNC_QUEUE_NAME,
  MEDIA_PROCESSING_QUEUE_NAME,
  MESSAGE_REMINDER_QUEUE_NAME,
  PURGE_DELETED_ACCOUNTS_QUEUE_NAME,
  PUSH_DELIVERY_QUEUE_NAME,
  SCHEDULED_MESSAGE_QUEUE_NAME,
  WORKSPACE_EXPORT_QUEUE_NAME,
} from "@empulz/shared";
import { createStorageService, getConfig } from "@empulz/api/integrations";
import { createBullMqConnection, createWorkerValkeyClient } from "./bullmq.js";
import { ANALYTICS_QUEUE_NAME, createAnalyticsRollupWorker } from "./analytics-worker.js";
import {
  CALENDAR_DAILY_DIGEST_QUEUE_NAME,
  createCalendarDigestWorker,
} from "./calendar-digest-worker.js";
import {
  CALENDAR_EARLY_REMINDERS_QUEUE_NAME,
  createCalendarReminderWorker,
} from "./calendar-reminder-worker.js";
import {
  EPHEMERAL_PURGE_QUEUE_NAME,
  createEphemeralPurgeWorker,
} from "./ephemeral-purge-worker.js";
import { createGuestExpiryWorker, GUEST_EXPIRY_QUEUE_NAME } from "./guest-expiry-worker.js";
import { createWorkspaceImporterWorker, IMPORTER_QUEUE_NAME } from "./importer-worker.js";
import {
  createAccountPurgeWorker,
  createDataExportWorker,
  createEmailDeliveryWorker,
  createGenericUnfurlWorker,
  createGitHubUnfurlWorker,
  createGoogleCalendarSyncWorker,
  createGoogleDriveUnfurlWorker,
  createMediaProcessingWorker,
  createMessageReminderWorker,
  createPushNotificationWorker,
  createScheduledMessageWorker,
  createWorkspaceExportWorker,
} from "./index.js";

const VALID_1X1_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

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
        if (addr && typeof addr === "object") boundPort = addr.port;
        resolve();
      });
    });
    return boundPort;
  };

  const stop = async (): Promise<void> => {
    for (const s of sockets) s.destroy();
    sockets.clear();
    if (server) {
      const s = server;
      server = null;
      await new Promise<void>((resolve) => s.close(() => resolve()));
    }
  };

  return { start, stop };
}

async function waitForJobDone(queue: Queue, jobId: string, timeoutMs = 8_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const job = await queue.getJob(jobId);
    if (job) {
      const state = await job.getState();
      if (state === "completed") return;
      if (state === "failed") {
        throw new Error(`Job ${jobId} on ${queue.name} failed: ${job.failedReason}`);
      }
    }
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for job ${jobId} on ${queue.name}`);
}

describe("Worker integration: all 18 workers under restricted RLS role, delayed/restart recovery, and Redis reconnect", () => {
  const runtimeUrl =
    process.env.DATABASE_URL ??
    "postgresql://empulz_app:empulz_app_dev_password@127.0.0.1:5433/empulz_chat_test";
  const adminUrl =
    process.env.DATABASE_MIGRATION_URL ??
    "postgresql://empulz:empulz_dev_password@127.0.0.1:5433/empulz_chat_test";
  const valkeyUrl =
    process.env.TEST_VALKEY_URL ?? process.env.VALKEY_URL ?? "redis://127.0.0.1:6380/1";

  let runtimePool: pg.Pool;
  let adminPool: pg.Pool;
  let storageDir: string;

  beforeAll(async () => {
    runtimePool = new pg.Pool({ connectionString: runtimeUrl, max: 5 });
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });
    storageDir = await fsp.mkdtemp(path.join(os.tmpdir(), "empulz-worker-int-"));
    // Verify runtimePool is NOT superuser / bypassrls
    const roleCheck = await runtimePool.query<{
      current_user: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
    }>(`SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`);
    expect(roleCheck.rows[0]?.rolsuper).toBe(false);
    expect(roleCheck.rows[0]?.rolbypassrls).toBe(false);
  });

  afterAll(async () => {
    await runtimePool.end();
    await adminPool.end();
    await fsp.rm(storageDir, { recursive: true, force: true });
  });

  beforeEach(async () => {
    await adminPool.query(
      "TRUNCATE users, workspaces, workspace_members, sessions, channels, channel_members, messages, attachments, message_reminders, scheduled_messages, data_export_jobs, workspace_exports, workspace_import_jobs CASCADE",
    );
  });

  it("processes one real job on each of the 18 workers using restricted runtime DB role under RLS", async () => {
    const valkey = createWorkerValkeyClient(valkeyUrl);
    const conn = createBullMqConnection(valkeyUrl);
    const config = getConfig();
    const storageService = createStorageService({ config, storageDir, valkey });

    // Seed workspace, user, channel, message, attachment
    const userId = crypto.randomUUID();
    const wsId = crypto.randomUUID();
    const channelId = crypto.randomUUID();
    const messageId = crypto.randomUUID();
    const attachmentId = crypto.randomUUID();
    const reminderId = crypto.randomUUID();
    const scheduledId = crypto.randomUUID();
    const exportJobId = crypto.randomUUID();
    const wsExportId = crypto.randomUUID();
    const importJobId = crypto.randomUUID();

    await adminPool.query(
      `INSERT INTO users (id, email, display_name, password_hash, email_verified_at)
       VALUES ($1, $2, 'Worker Tester', 'hash', now())`,
      [userId, `worker-${userId}@empulz.test`],
    );
    await adminPool.query(
      `INSERT INTO workspaces (id, name, slug)
       VALUES ($1, 'Worker WS', $2)`,
      [wsId, `worker-ws-${wsId.slice(0, 8)}`],
    );
    await adminPool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`,
      [wsId, userId],
    );
    await adminPool.query(
      `INSERT INTO channels (id, workspace_id, name, type, created_by)
       VALUES ($1, $2, 'general', 'public', $3)`,
      [channelId, wsId, userId],
    );
    await adminPool.query(
      `INSERT INTO channel_members (workspace_id, channel_id, user_id) VALUES ($1, $2, $3)`,
      [wsId, channelId, userId],
    );
    await adminPool.query(
      `INSERT INTO messages (id, workspace_id, channel_id, author_id, body, client_msg_id, seq)
       VALUES ($1, $2, $3, $4, 'hello worker', $5, 1)`,
      [messageId, wsId, channelId, userId, crypto.randomUUID()],
    );
    await adminPool.query(`UPDATE channels SET last_seq = 1 WHERE id = $1`, [channelId]);

    const mediaKey = `media-${attachmentId}.png`;
    await storageService.writeObject!({
      storageKey: mediaKey,
      body: VALID_1X1_PNG,
      mimeType: "image/png",
      fileName: "tiny.png",
    });
    await adminPool.query(
      `INSERT INTO attachments (id, workspace_id, uploader_id, file_name, file_size, mime_type, storage_key, status)
       VALUES ($1, $2, $3, 'tiny.png', $4, 'image/png', $5, 'ready')`,
      [attachmentId, wsId, userId, VALID_1X1_PNG.length, mediaKey],
    );

    await adminPool.query(
      `INSERT INTO message_reminders (id, workspace_id, user_id, message_id, due_at, status)
       VALUES ($1, $2, $3, $4, now(), 'pending')`,
      [reminderId, wsId, userId, messageId],
    );
    await adminPool.query(
      `INSERT INTO scheduled_messages (id, workspace_id, channel_id, user_id, body, scheduled_for, status)
       VALUES ($1, $2, $3, $4, 'scheduled body', now(), 'pending')`,
      [scheduledId, wsId, channelId, userId],
    );
    await adminPool.query(
      `INSERT INTO data_export_jobs (id, user_id, status) VALUES ($1, $2, 'pending')`,
      [exportJobId, userId],
    );
    await adminPool.query(
      `INSERT INTO workspace_exports (id, workspace_id, requester_id, status, expires_at)
       VALUES ($1, $2, $3, 'pending', now() + interval '7 days')`,
      [wsExportId, wsId, userId],
    );
    const emptyZipKey = `import-${importJobId}.zip`;
    // Minimal 22-byte empty ZIP (End of Central Directory record)
    const emptyZip = Buffer.from("504b0506" + "00".repeat(18), "hex");
    await storageService.writeObject!({
      storageKey: emptyZipKey,
      body: emptyZip,
      mimeType: "application/zip",
      fileName: "export.zip",
    });
    await adminPool.query(
      `INSERT INTO workspace_import_jobs (id, workspace_id, source_type, file_storage_key, created_by, status)
       VALUES ($1, $2, 'slack', $3, $4, 'pending')`,
      [importJobId, wsId, emptyZipKey, userId],
    );

    const mockFetch = vi.fn(
      async () => new Response("<html><title>Test</title></html>", { status: 200 }),
    ) as unknown as typeof fetch;
    const sentEmails: unknown[] = [];

    const workers = [
      createGitHubUnfurlWorker({ db: runtimePool, valkey, connection: conn, fetchImpl: mockFetch }),
      createGoogleDriveUnfurlWorker({
        db: runtimePool,
        valkey,
        connection: conn,
        fetchImpl: mockFetch,
      }),
      createGenericUnfurlWorker({
        db: runtimePool,
        valkey,
        connection: conn,
        fetchImpl: mockFetch,
      }),
      createGoogleCalendarSyncWorker({
        db: runtimePool,
        valkey,
        connection: conn,
        fetchImpl: mockFetch,
      }),
      createEmailDeliveryWorker({
        connection: conn,
        transport: {
          sendMail: async (msg) => {
            sentEmails.push(msg);
          },
        },
      }),
      createPushNotificationWorker({ db: runtimePool, connection: conn }),
      createDataExportWorker({ db: runtimePool, valkey, config, storageService, connection: conn }),
      createMessageReminderWorker({ db: runtimePool, valkey, connection: conn }),
      createMediaProcessingWorker({
        db: runtimePool,
        config,
        valkey,
        storageService,
        connection: conn,
      }),
      createWorkspaceExportWorker({
        db: runtimePool,
        valkey,
        config,
        storageService,
        connection: conn,
      }),
      createAccountPurgeWorker({ db: runtimePool, connection: conn }),
      createScheduledMessageWorker({ db: runtimePool, valkey, connection: conn }),
      createCalendarReminderWorker({ db: runtimePool, valkey, connection: conn }),
      createCalendarDigestWorker({ db: runtimePool, valkey, connection: conn }),
      createEphemeralPurgeWorker({ db: runtimePool, connection: conn }),
      createGuestExpiryWorker({ db: runtimePool, connection: conn, valkey }),
      createAnalyticsRollupWorker({ db: runtimePool, connection: conn }),
      createWorkspaceImporterWorker({ db: runtimePool, valkey, connection: conn, storageService }),
    ];

    const queues = [
      new Queue(GITHUB_UNFURL_QUEUE_NAME, { connection: conn }),
      new Queue(GDRIVE_UNFURL_QUEUE_NAME, { connection: conn }),
      new Queue(GENERIC_UNFURL_QUEUE_NAME, { connection: conn }),
      new Queue(GOOGLE_CALENDAR_SYNC_QUEUE_NAME, { connection: conn }),
      new Queue(EMAIL_DELIVERY_QUEUE_NAME, { connection: conn }),
      new Queue(PUSH_DELIVERY_QUEUE_NAME, { connection: conn }),
      new Queue(DATA_EXPORT_QUEUE_NAME, { connection: conn }),
      new Queue(MESSAGE_REMINDER_QUEUE_NAME, { connection: conn }),
      new Queue(MEDIA_PROCESSING_QUEUE_NAME, { connection: conn }),
      new Queue(WORKSPACE_EXPORT_QUEUE_NAME, { connection: conn }),
      new Queue(PURGE_DELETED_ACCOUNTS_QUEUE_NAME, { connection: conn }),
      new Queue(SCHEDULED_MESSAGE_QUEUE_NAME, { connection: conn }),
      new Queue(CALENDAR_EARLY_REMINDERS_QUEUE_NAME, { connection: conn }),
      new Queue(CALENDAR_DAILY_DIGEST_QUEUE_NAME, { connection: conn }),
      new Queue(EPHEMERAL_PURGE_QUEUE_NAME, { connection: conn }),
      new Queue(GUEST_EXPIRY_QUEUE_NAME, { connection: conn }),
      new Queue(ANALYTICS_QUEUE_NAME, { connection: conn }),
      new Queue(IMPORTER_QUEUE_NAME, { connection: conn }),
    ];

    try {
      await Promise.all(workers.map((w) => w.waitUntilReady()));

      const suffix = crypto.randomUUID();
      const jobs: Array<[Queue, string, Record<string, unknown>]> = [
        [
          queues[0]!,
          `gh-${suffix}`,
          {
            workspaceId: wsId,
            channelId,
            messageId,
            authorId: userId,
            urls: ["https://github.com/octocat/Hello-World"],
          },
        ],
        [
          queues[1]!,
          `gd-${suffix}`,
          {
            workspaceId: wsId,
            channelId,
            messageId,
            authorId: userId,
            urls: ["https://drive.google.com/file/d/abc/view"],
          },
        ],
        [
          queues[2]!,
          `ge-${suffix}`,
          {
            workspaceId: wsId,
            channelId,
            messageId,
            authorId: userId,
            urls: ["https://example.com"],
          },
        ],
        [queues[3]!, `gc-${suffix}`, { workspaceId: wsId, userId }],
        [
          queues[4]!,
          `em-${suffix}`,
          {
            type: "verify_email",
            email: `worker-${userId}@empulz.test`,
            displayName: "Worker",
            token: "tok-1234567890abcdef",
            verificationUrl: "http://localhost:5173/verify?token=tok-1234567890abcdef",
          },
        ],
        [
          queues[5]!,
          `pu-${suffix}`,
          {
            type: "send_push",
            userId,
            title: "Hi",
            body: "Msg",
            data: { url: `/w/${wsId}/c/${channelId}`, workspaceId: wsId, channelId, messageId },
          },
        ],
        [queues[6]!, `de-${suffix}`, { jobId: exportJobId, userId }],
        [queues[7]!, `rm-${suffix}`, { reminderId, workspaceId: wsId, userId, messageId }],
        [
          queues[8]!,
          `md-${suffix}`,
          { attachmentId, workspaceId: wsId, storageKey: mediaKey, mimeType: "image/png" },
        ],
        [
          queues[9]!,
          `we-${suffix}`,
          { exportId: wsExportId, workspaceId: wsId, requesterId: userId },
        ],
        [queues[10]!, `ap-${suffix}`, {}],
        [
          queues[11]!,
          `sm-${suffix}`,
          { scheduledMessageId: scheduledId, workspaceId: wsId, channelId, userId },
        ],
        [queues[12]!, `cr-${suffix}`, {}],
        [queues[13]!, `cd-${suffix}`, {}],
        [queues[14]!, `ep-${suffix}`, {}],
        [queues[15]!, `gx-${suffix}`, {}],
        [queues[16]!, `an-${suffix}`, {}],
        [queues[17]!, `im-${suffix}`, { jobId: importJobId, workspaceId: wsId }],
      ];

      await Promise.all(jobs.map(([q, id, data]) => q.add(q.name, data, { jobId: id })));
      await Promise.all(jobs.map(([q, id]) => waitForJobDone(q, id, 12_000)));

      expect(sentEmails).toHaveLength(1);
      const remCheck = await adminPool.query<{ status: string }>(
        `SELECT status FROM message_reminders WHERE id = $1`,
        [reminderId],
      );
      expect(remCheck.rows[0]?.status).toBe("completed");

      const schedCheck = await adminPool.query<{ status: string }>(
        `SELECT status FROM scheduled_messages WHERE id = $1`,
        [scheduledId],
      );
      expect(schedCheck.rows[0]?.status).toBe("sent");

      const attCheck = await adminPool.query<{ quarantine_status: string }>(
        `SELECT quarantine_status FROM attachments WHERE id = $1`,
        [attachmentId],
      );
      expect(attCheck.rows[0]?.quarantine_status).toBe("clean");
    } finally {
      await Promise.all(workers.map((w) => w.close()));
      await Promise.all(queues.map((q) => q.close()));
      await conn.quit();
      await valkey.quit();
    }
  });

  it("delivers delayed scheduled message and reminder on time and exactly once even across a worker restart", async () => {
    const valkey = createWorkerValkeyClient(valkeyUrl);
    const conn = createBullMqConnection(valkeyUrl);

    const userId = crypto.randomUUID();
    const wsId = crypto.randomUUID();
    const channelId = crypto.randomUUID();
    const messageId = crypto.randomUUID();
    const reminderId = crypto.randomUUID();
    const scheduledId = crypto.randomUUID();

    await adminPool.query(
      `INSERT INTO users (id, email, display_name, password_hash, email_verified_at)
       VALUES ($1, $2, 'Delay Tester', 'hash', now())`,
      [userId, `delay-${userId}@empulz.test`],
    );
    await adminPool.query(`INSERT INTO workspaces (id, name, slug) VALUES ($1, 'Delay WS', $2)`, [
      wsId,
      `delay-ws-${wsId.slice(0, 8)}`,
    ]);
    await adminPool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'admin')`,
      [wsId, userId],
    );
    await adminPool.query(
      `INSERT INTO channels (id, workspace_id, name, type, created_by) VALUES ($1, $2, 'general', 'public', $3)`,
      [channelId, wsId, userId],
    );
    await adminPool.query(
      `INSERT INTO channel_members (workspace_id, channel_id, user_id) VALUES ($1, $2, $3)`,
      [wsId, channelId, userId],
    );
    await adminPool.query(
      `INSERT INTO messages (id, workspace_id, channel_id, author_id, body, client_msg_id, seq) VALUES ($1, $2, $3, $4, 'base', $5, 1)`,
      [messageId, wsId, channelId, userId, crypto.randomUUID()],
    );
    await adminPool.query(`UPDATE channels SET last_seq = 1 WHERE id = $1`, [channelId]);
    await adminPool.query(
      `INSERT INTO message_reminders (id, workspace_id, user_id, message_id, due_at, status)
       VALUES ($1, $2, $3, $4, now() + interval '1 second', 'pending')`,
      [reminderId, wsId, userId, messageId],
    );
    await adminPool.query(
      `INSERT INTO scheduled_messages (id, workspace_id, channel_id, user_id, body, scheduled_for, status)
       VALUES ($1, $2, $3, $4, 'delayed-once', now() + interval '1 second', 'pending')`,
      [scheduledId, wsId, channelId, userId],
    );

    const schedQueue = new Queue(SCHEDULED_MESSAGE_QUEUE_NAME, { connection: conn });
    const remQueue = new Queue(MESSAGE_REMINDER_QUEUE_NAME, { connection: conn });

    const schedW1 = createScheduledMessageWorker({ db: runtimePool, valkey, connection: conn });
    const remW1 = createMessageReminderWorker({ db: runtimePool, valkey, connection: conn });
    await Promise.all([schedW1.waitUntilReady(), remW1.waitUntilReady()]);

    const schedJobId = `sched-${scheduledId}`;
    const remJobId = `reminder-${reminderId}`;
    const enqueuedAt = Date.now();
    await schedQueue.add(
      "send_scheduled_message",
      { scheduledMessageId: scheduledId, workspaceId: wsId, channelId, userId },
      { jobId: schedJobId, delay: 1_200 },
    );
    await remQueue.add(
      "message-reminder",
      { reminderId, workspaceId: wsId, userId, messageId },
      { jobId: remJobId, delay: 1_200 },
    );

    // Restart workers in the middle of the delay!
    await Promise.all([schedW1.close(), remW1.close()]);
    const schedW2 = createScheduledMessageWorker({ db: runtimePool, valkey, connection: conn });
    const remW2 = createMessageReminderWorker({ db: runtimePool, valkey, connection: conn });

    try {
      await Promise.all([
        waitForJobDone(schedQueue, schedJobId, 5_000),
        waitForJobDone(remQueue, remJobId, 5_000),
      ]);
      const elapsed = Date.now() - enqueuedAt;
      expect(elapsed).toBeLessThan(5_000);

      const sentMsgs = await adminPool.query<{ count: string }>(
        `SELECT count(*) FROM messages WHERE workspace_id = $1 AND body = 'delayed-once'`,
        [wsId],
      );
      expect(Number(sentMsgs.rows[0]?.count)).toBe(1);

      const remCheck = await adminPool.query<{ status: string }>(
        `SELECT status FROM message_reminders WHERE id = $1`,
        [reminderId],
      );
      expect(remCheck.rows[0]?.status).toBe("completed");
    } finally {
      await Promise.all([schedW2.close(), remW2.close(), schedQueue.close(), remQueue.close()]);
      await conn.quit();
      await valkey.quit();
    }
  });

  it("survives Redis drop and reconnects to process subsequent jobs without crashing", async () => {
    const parsedTarget = new URL(valkeyUrl);
    const proxy = createFlakyRedisProxy(parsedTarget.hostname, Number(parsedTarget.port || 6379));
    const proxyPort = await proxy.start();
    const proxyUrl = `redis://127.0.0.1:${proxyPort}`;

    const conn = createBullMqConnection(proxyUrl);
    conn.on("error", () => {});
    const workerErrors: unknown[] = [];
    const worker = createAccountPurgeWorker({
      db: runtimePool,
      connection: conn,
      logger: {
        info: () => {},
        warn: () => {},
        error: (obj, msg) => workerErrors.push({ obj, msg }),
      },
    });
    const queue = new Queue(PURGE_DELETED_ACCOUNTS_QUEUE_NAME, { connection: conn });
    queue.on("error", () => {});

    try {
      await worker.waitUntilReady();

      // Drop Redis while worker runs
      await proxy.stop();
      await new Promise((r) => setTimeout(r, 400));

      // Bring Redis back up
      await proxy.start();
      const jobId = `reconnect-${crypto.randomUUID()}`;
      await queue.add(PURGE_DELETED_ACCOUNTS_QUEUE_NAME, {}, { jobId });
      await waitForJobDone(queue, jobId, 10_000);
    } finally {
      await worker.close();
      await queue.close();
      conn.disconnect();
      await proxy.stop();
    }
  });
});
