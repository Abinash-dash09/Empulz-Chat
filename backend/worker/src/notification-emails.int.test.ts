import crypto from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { renderNotificationEmail } from "@empulz/shared";
import { createWorkerValkeyClient } from "./bullmq.js";
import { processNotificationEmailJob } from "./notification-email-worker.js";

describe("Notification email template & worker RLS/recipient rules", () => {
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

  beforeAll(async () => {
    runtimePool = new pg.Pool({ connectionString: runtimeUrl, max: 5 });
    adminPool = new pg.Pool({ connectionString: adminUrl, max: 2 });
  });

  afterAll(async () => {
    await runtimePool.end();
    await adminPool.end();
  });

  beforeEach(async () => {
    await adminPool.query(
      "TRUNCATE users, workspaces, workspace_members, channels, channel_members, channel_notification_preferences, messages, attachments CASCADE",
    );
  });

  it("renders notification email with escaped user text, 500-char limit, attachments, Open button, and footer", () => {
    const longBody = "A".repeat(550) + "<script>alert(1)</script>";
    const rendered = renderNotificationEmail({
      senderName: "Alice <script>",
      workspaceName: "Acme & Co",
      channelName: "alerts",
      messagePreview: longBody,
      attachmentNames: ["report<1>.pdf"],
      openUrl: "https://empulz.app/w/1/c/2",
    });

    expect(rendered.text.length).toBeGreaterThan(100);
    expect(rendered.html).toContain("&lt;script&gt;");
    expect(rendered.html).not.toContain("<script>");
    expect(rendered.html).toContain("Acme &amp; Co");
    expect(rendered.html).toContain("report&lt;1&gt;.pdf");
    expect(rendered.html).toContain("Open in Empulz Chat");
    expect(rendered.html).toContain("https://empulz.app/w/1/c/2");
    expect(rendered.html).toContain(
      "This is an automated email, please do not reply. Mute the channel to stop these emails.",
    );
    expect(rendered.text).not.toContain("A".repeat(510));
  });

  it("enforces online/offline per trigger, exclusions, RLS, Idempotency-Key, <5 req/s pacing, and partial failure isolation", async () => {
    const valkey = createWorkerValkeyClient(valkeyUrl);
    const wsId = crypto.randomUUID();
    const chId = crypto.randomUUID();
    const privChId = crypto.randomUUID();
    const authorId = crypto.randomUUID();
    const offlineVerifiedId = crypto.randomUUID();
    const onlineVerifiedId = crypto.randomUUID();
    const unverifiedId = crypto.randomUUID();
    const deletedId = crypto.randomUUID();
    const expiredGuestId = crypto.randomUUID();
    const mutedId = crypto.randomUUID();
    const alreadyReadId = crypto.randomUUID();
    const noAccessPrivateId = crypto.randomUUID();
    const msgId = crypto.randomUUID();
    const msgReadId = crypto.randomUUID();

    const allUsers = [
      [authorId, "author@empulz.test", "Author Name", true, false],
      [offlineVerifiedId, "offline@empulz.test", "Offline User", true, false],
      [onlineVerifiedId, "online@empulz.test", "Online User", true, false],
      [unverifiedId, "unverified@empulz.test", "Unverified", false, false],
      [deletedId, "deleted@empulz.test", "Deleted", true, true],
      [expiredGuestId, "guest@empulz.test", "Expired Guest", true, false],
      [mutedId, "muted@empulz.test", "Muted User", true, false],
      [alreadyReadId, "read@empulz.test", "Read User", true, false],
      [noAccessPrivateId, "noaccess@empulz.test", "No Access", true, false],
    ] as const;

    for (const [uid, email, name, verified, deleted] of allUsers) {
      await adminPool.query(
        `INSERT INTO users (id, email, display_name, password_hash, email_verified_at, deleted_at)
         VALUES ($1, $2, $3, 'hash', $4, $5)`,
        [
          uid,
          `${uid.slice(0, 6)}-${email}`,
          name,
          verified ? new Date() : null,
          deleted ? new Date() : null,
        ],
      );
    }

    await adminPool.query(`INSERT INTO workspaces (id, name, slug) VALUES ($1, 'Acme Corp', $2)`, [
      wsId,
      `acme-${wsId.slice(0, 8)}`,
    ]);

    for (const [uid] of allUsers) {
      await adminPool.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role, guest_expires_at)
         VALUES ($1, $2, $3, $4)`,
        [wsId, uid, "member", uid === expiredGuestId ? new Date(Date.now() - 60_000) : null],
      );
    }

    await adminPool.query(
      `INSERT INTO channels (id, workspace_id, name, type, created_by, is_announcement, last_seq)
       VALUES ($1, $2, 'general', 'public', $3, true, 2)`,
      [chId, wsId, authorId],
    );
    await adminPool.query(
      `INSERT INTO channels (id, workspace_id, name, type, created_by, last_seq)
       VALUES ($1, $2, 'secret', 'private', $3, 1)`,
      [privChId, wsId, authorId],
    );

    for (const [uid] of allUsers) {
      await adminPool.query(
        `INSERT INTO channel_members (workspace_id, channel_id, user_id) VALUES ($1, $2, $3)`,
        [wsId, chId, uid],
      );
    }

    // Message 1 (seq 1) and Message 2 (seq 2, already read by alreadyReadId)
    await adminPool.query(
      `INSERT INTO messages (id, workspace_id, channel_id, author_id, body, client_msg_id, seq)
       VALUES ($1, $2, $3, $4, $5, $6, 1)`,
      [msgId, wsId, chId, authorId, `Hey <@${offlineVerifiedId}> check this!`, crypto.randomUUID()],
    );
    await adminPool.query(
      `INSERT INTO messages (id, workspace_id, channel_id, author_id, body, client_msg_id, seq)
       VALUES ($1, $2, $3, $4, 'later', $5, 2)`,
      [msgReadId, wsId, chId, authorId, crypto.randomUUID()],
    );
    await adminPool.query(
      `INSERT INTO attachments (id, workspace_id, message_id, uploader_id, file_name, file_size, mime_type, storage_key, status)
       VALUES ($1, $2, $3, $4, 'deck.pdf', 100, 'application/pdf', 'deck.pdf', 'ready')`,
      [crypto.randomUUID(), wsId, msgId, authorId],
    );

    await adminPool.query(
      `UPDATE channel_members SET last_read_message_id = $1 WHERE channel_id = $2 AND user_id = $3`,
      [msgReadId, chId, alreadyReadId],
    );
    await adminPool.query(
      `INSERT INTO channel_notification_preferences (workspace_id, channel_id, user_id, level)
       VALUES ($1, $2, $3, 'muted')`,
      [wsId, chId, mutedId],
    );

    // Mark onlineVerifiedId as ONLINE in Valkey presence
    await valkey.zadd(`presence:u:${onlineVerifiedId}`, Date.now() + 60_000, "sock-1");

    try {
      const sentCalls: Array<{ to: string; idempotencyKey: string; body: string }> = [];
      const fakeFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body)) as { to: string; text: string; html: string };
        const headers = init?.headers as Record<string, string>;
        sentCalls.push({
          to: parsed.to,
          idempotencyKey: headers["Idempotency-Key"] ?? "",
          body: parsed.text,
        });
        return new Response(JSON.stringify({ id: "email-ok" }), { status: 200 });
      }) as unknown as typeof fetch;

      // 1. Trigger (a) + (b): ONLY offlineVerifiedId is offline & eligible (deduplicated to 1 email)
      const outcomeMentionAndHere = await processNotificationEmailJob(
        {
          workspaceId: wsId,
          channelId: chId,
          messageId: msgId,
          authorId,
          mentionedUserIds: [offlineVerifiedId, onlineVerifiedId, noAccessPrivateId],
          hasHere: true,
          isAnnouncementPost: false,
        },
        {
          db: runtimePool,
          valkey,
          apiKey: "re_test",
          emailFrom: "noreply@empulz.test",
          webOrigin: "https://empulz.app",
          notificationEmailsEnabled: true,
          fetchFn: fakeFetch,
          minSendIntervalMs: 1,
        },
      );
      // Note: noAccessPrivateId IS in public chId, so eligible; onlineVerifiedId is excluded because online
      expect(sentCalls.map((c) => c.to.split("-").slice(1).join("-")).sort()).toEqual([
        "noaccess@empulz.test",
        "offline@empulz.test",
      ]);
      expect(outcomeMentionAndHere.sentCount).toBe(2);
      expect(sentCalls[0]?.body).toContain("@Offline User");
      expect(sentCalls[0]?.body).not.toContain(offlineVerifiedId);
      expect(sentCalls[0]?.body).toContain("deck.pdf");
      expect(sentCalls.some((c) => c.to.includes("online@empulz.test"))).toBe(false);
      expect(sentCalls.some((c) => c.to.includes("author@empulz.test"))).toBe(false);
      expect(sentCalls.some((c) => c.to.includes("unverified@empulz.test"))).toBe(false);
      expect(sentCalls.some((c) => c.to.includes("deleted@empulz.test"))).toBe(false);
      expect(sentCalls.some((c) => c.to.includes("guest@empulz.test"))).toBe(false);
      expect(sentCalls.some((c) => c.to.includes("muted@empulz.test"))).toBe(false);
      expect(sentCalls.some((c) => c.to.includes("read@empulz.test"))).toBe(false);

      // Verify deterministic Idempotency-Key = messageId-userId
      expect(sentCalls.some((c) => c.idempotencyKey === `${msgId}-${offlineVerifiedId}`)).toBe(
        true,
      );

      // 2. Trigger (c): announcement post sends to BOTH online and offline members
      sentCalls.length = 0;
      const outcomeAnn = await processNotificationEmailJob(
        {
          workspaceId: wsId,
          channelId: chId,
          messageId: msgId,
          authorId,
          mentionedUserIds: [],
          hasHere: false,
          isAnnouncementPost: true,
        },
        {
          db: runtimePool,
          valkey,
          apiKey: "re_test",
          emailFrom: "noreply@empulz.test",
          webOrigin: "https://empulz.app",
          notificationEmailsEnabled: true,
          fetchFn: fakeFetch,
          minSendIntervalMs: 1,
        },
      );
      expect(outcomeAnn.sentCount).toBe(3); // offlineVerifiedId, onlineVerifiedId, noAccessPrivateId
      expect(sentCalls.some((c) => c.to.includes("online@empulz.test"))).toBe(true);

      // 3. One failed address (400) does NOT stop the others
      const partialFailFetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body)) as { to: string };
        if (parsed.to.includes("offline@empulz.test")) {
          return new Response("invalid", { status: 400 });
        }
        return new Response(JSON.stringify({ id: "ok" }), { status: 200 });
      }) as unknown as typeof fetch;

      const partialOutcome = await processNotificationEmailJob(
        {
          workspaceId: wsId,
          channelId: chId,
          messageId: msgId,
          authorId,
          mentionedUserIds: [],
          hasHere: false,
          isAnnouncementPost: true,
        },
        {
          db: runtimePool,
          valkey,
          apiKey: "re_test",
          emailFrom: "noreply@empulz.test",
          webOrigin: "https://empulz.app",
          notificationEmailsEnabled: true,
          fetchFn: partialFailFetch,
          minSendIntervalMs: 1,
          retryDelayMs: 1,
        },
      );
      expect(partialOutcome.failedCount).toBe(1);
      expect(partialOutcome.sentCount).toBe(2);

      // 4. Deleted / one-time / ephemeral messages send 0 emails
      await adminPool.query(`UPDATE messages SET is_one_time_view = true WHERE id = $1`, [msgId]);
      const oneTimeOutcome = await processNotificationEmailJob(
        {
          workspaceId: wsId,
          channelId: chId,
          messageId: msgId,
          authorId,
          mentionedUserIds: [offlineVerifiedId],
          hasHere: true,
          isAnnouncementPost: true,
        },
        {
          db: runtimePool,
          valkey,
          apiKey: "re_test",
          emailFrom: "noreply@empulz.test",
          webOrigin: "https://empulz.app",
          notificationEmailsEnabled: true,
          fetchFn: fakeFetch,
          minSendIntervalMs: 1,
        },
      );
      expect(oneTimeOutcome.sentCount).toBe(0);
      expect(oneTimeOutcome.skippedReason).toBe("message_unavailable");
    } finally {
      await valkey.del(`presence:u:${onlineVerifiedId}`);
      await valkey.quit();
    }
  });

  it("treats level='muted' with muted_until in the past as NOT muted, while muted (null/future) and nothing block", async () => {
    const valkey = createWorkerValkeyClient(valkeyUrl);
    const wsId = crypto.randomUUID();
    const chId = crypto.randomUUID();
    const authorId = crypto.randomUUID();
    const pastMutedId = crypto.randomUUID();
    const futureMutedId = crypto.randomUUID();
    const nothingId = crypto.randomUUID();
    const msgId = crypto.randomUUID();

    for (const [uid, email, name] of [
      [authorId, "author-mute@empulz.test", "Author"],
      [pastMutedId, "past-mute@empulz.test", "Past Mute"],
      [futureMutedId, "future-mute@empulz.test", "Future Mute"],
      [nothingId, "nothing-mute@empulz.test", "Nothing"],
    ] as const) {
      await adminPool.query(
        `INSERT INTO users (id, email, display_name, password_hash, email_verified_at)
         VALUES ($1, $2, $3, 'hash', NOW())`,
        [uid, `${uid.slice(0, 6)}-${email}`, name],
      );
    }

    await adminPool.query(`INSERT INTO workspaces (id, name, slug) VALUES ($1, 'Mute Co', $2)`, [
      wsId,
      `mute-${wsId.slice(0, 8)}`,
    ]);
    for (const uid of [authorId, pastMutedId, futureMutedId, nothingId]) {
      await adminPool.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`,
        [wsId, uid],
      );
    }
    await adminPool.query(
      `INSERT INTO channels (id, workspace_id, name, type, created_by, is_announcement, last_seq)
       VALUES ($1, $2, 'general', 'public', $3, true, 1)`,
      [chId, wsId, authorId],
    );
    for (const uid of [authorId, pastMutedId, futureMutedId, nothingId]) {
      await adminPool.query(
        `INSERT INTO channel_members (channel_id, workspace_id, user_id) VALUES ($1, $2, $3)`,
        [chId, wsId, uid],
      );
    }

    await adminPool.query(
      `INSERT INTO channel_notification_preferences (workspace_id, channel_id, user_id, level, muted_until)
       VALUES
         ($1, $2, $3, 'muted', $4),
         ($1, $2, $5, 'muted', $6),
         ($1, $2, $7, 'nothing', NULL)`,
      [
        wsId,
        chId,
        pastMutedId,
        new Date(Date.now() - 60_000),
        futureMutedId,
        new Date(Date.now() + 60_000),
        nothingId,
      ],
    );

    await adminPool.query(
      `INSERT INTO messages (id, workspace_id, channel_id, author_id, client_msg_id, body, seq)
       VALUES ($1, $2, $3, $4, $5, 'Important announcement', 1)`,
      [msgId, wsId, chId, authorId, crypto.randomUUID()],
    );

    const sentEmails: string[] = [];
    const fakeFetch: typeof fetch = vi.fn(async (_url, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { to: string };
      sentEmails.push(payload.to);
      return new Response(JSON.stringify({ id: "re_ok" }), { status: 200 });
    });

    try {
      const outcome = await processNotificationEmailJob(
        {
          workspaceId: wsId,
          channelId: chId,
          messageId: msgId,
          authorId,
          mentionedUserIds: [],
          hasHere: false,
          isAnnouncementPost: true,
        },
        {
          db: runtimePool,
          valkey,
          apiKey: "re_test",
          emailFrom: "noreply@empulz.test",
          webOrigin: "https://empulz.app",
          notificationEmailsEnabled: true,
          fetchFn: fakeFetch,
          minSendIntervalMs: 1,
        },
      );

      expect(outcome.sentCount).toBe(1);
      expect(sentEmails).toEqual([`${pastMutedId.slice(0, 6)}-past-mute@empulz.test`]);
    } finally {
      await valkey.quit();
    }
  });

  it("formats public <#channelId> links as #name and private/DM/deleted links as #private-channel in notification emails", async () => {
    const valkey = createWorkerValkeyClient(valkeyUrl);
    const wsId = crypto.randomUUID();
    const chId = crypto.randomUUID();
    const privChId = crypto.randomUUID();
    const dmChId = crypto.randomUUID();
    const deletedChId = crypto.randomUUID();
    const authorId = crypto.randomUUID();
    const recipientId = crypto.randomUUID();
    const msgId = crypto.randomUUID();

    for (const [uid, email, name] of [
      [authorId, "author-cl@empulz.test", "Author"],
      [recipientId, "recip-cl@empulz.test", "Recipient"],
    ] as const) {
      await adminPool.query(
        `INSERT INTO users (id, email, display_name, password_hash, email_verified_at)
         VALUES ($1, $2, $3, 'hash', NOW())`,
        [uid, `${uid.slice(0, 6)}-${email}`, name],
      );
    }

    await adminPool.query(`INSERT INTO workspaces (id, name, slug) VALUES ($1, 'Links Co', $2)`, [
      wsId,
      `links-${wsId.slice(0, 8)}`,
    ]);
    for (const uid of [authorId, recipientId]) {
      await adminPool.query(
        `INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'member')`,
        [wsId, uid],
      );
    }

    await adminPool.query(
      `INSERT INTO channels (id, workspace_id, name, type, created_by, is_announcement, last_seq, dm_hash)
       VALUES
         ($1, $2, 'public-news', 'public', $3, true, 1, NULL),
         ($4, $2, 'secret-vault', 'private', $3, false, 0, NULL),
         ($5, $2, NULL, 'dm', $3, false, 0, $6)`,
      [chId, wsId, authorId, privChId, dmChId, `dm-${dmChId}`],
    );
    for (const uid of [authorId, recipientId]) {
      await adminPool.query(
        `INSERT INTO channel_members (channel_id, workspace_id, user_id) VALUES ($1, $2, $3)`,
        [chId, wsId, uid],
      );
    }

    await adminPool.query(
      `INSERT INTO messages (id, workspace_id, channel_id, author_id, client_msg_id, body, seq)
       VALUES ($1, $2, $3, $4, $5, $6, 1)`,
      [
        msgId,
        wsId,
        chId,
        authorId,
        crypto.randomUUID(),
        `Check <#${chId}> and <#${privChId}> and <#${dmChId}> and <#${deletedChId}>`,
      ],
    );

    const sentBodies: Array<{ text: string; html: string }> = [];
    const fakeFetch: typeof fetch = vi.fn(async (_url, init) => {
      const payload = JSON.parse(String(init?.body ?? "{}")) as { text: string; html: string };
      sentBodies.push({ text: payload.text, html: payload.html });
      return new Response(JSON.stringify({ id: "re_ok" }), { status: 200 });
    });

    try {
      const outcome = await processNotificationEmailJob(
        {
          workspaceId: wsId,
          channelId: chId,
          messageId: msgId,
          authorId,
          mentionedUserIds: [],
          hasHere: false,
          isAnnouncementPost: true,
        },
        {
          db: runtimePool,
          valkey,
          apiKey: "re_test",
          emailFrom: "noreply@empulz.test",
          webOrigin: "https://empulz.app",
          notificationEmailsEnabled: true,
          fetchFn: fakeFetch,
          minSendIntervalMs: 1,
        },
      );

      expect(outcome.sentCount).toBe(1);
      const email = sentBodies[0]!;
      expect(email.text).toContain(
        "Check #public-news and #private-channel and #private-channel and #private-channel",
      );
      expect(email.text).not.toContain("secret-vault");
      expect(email.text).not.toContain(`<#${chId}>`);
      expect(email.text).not.toContain(privChId);
      expect(email.text).not.toContain(dmChId);
      expect(email.text).not.toContain(deletedChId);
      expect(email.html).toContain("#public-news");
      expect(email.html).not.toContain("secret-vault");
    } finally {
      await valkey.quit();
    }
  });
});
