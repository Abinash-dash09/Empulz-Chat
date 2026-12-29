import { Worker, type Job } from "bullmq";
import type { Redis } from "ioredis";
import type { Pool } from "pg";
import {
  NOTIFICATION_EMAIL_QUEUE_NAME,
  WS_PRESENCE_SNAPSHOT_LIMIT,
  formatChannelLinksInText,
  notificationEmailJobSchema,
  renderNotificationEmail,
  type NotificationEmailJobPayload,
} from "@empulz/shared";
import {
  canAccessChannel,
  getWorkspaceOnlineUsers,
  pickChannelLinksForBody,
  resolvePublicChannelLinks,
  sendResendEmail,
  withTenantContext,
  type ResendEmailLogger,
  type WorkspaceRole,
} from "@empulz/api/integrations";
import { attachWorkerErrorHandler, BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS } from "./bullmq.js";
import type { WorkerLogger } from "./worker.js";

const DEFAULT_MIN_SEND_INTERVAL_MS = 220; // < 5 requests/second
const UUID_MENTION_RE =
  /<@([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})>|@([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/gi;

export interface ProcessNotificationEmailDeps {
  db: Pool;
  valkey: Redis;
  apiKey?: string;
  emailFrom?: string;
  webOrigin: string;
  notificationEmailsEnabled: boolean;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
  minSendIntervalMs?: number;
  logger?: WorkerLogger & ResendEmailLogger;
}

export interface NotificationEmailOutcome {
  sentCount: number;
  skippedReason?: string;
  failedCount: number;
}

interface CandidateRow {
  user_id: string;
  email: string;
  display_name: string;
  email_verified_at: Date | null;
  deleted_at: Date | null;
  role: WorkspaceRole;
  guest_expires_at: Date | null;
  in_channel: boolean;
  notif_level: string | null;
  muted_until: Date | null;
  last_read_seq: string | number | null;
}

export async function processNotificationEmailJob(
  rawPayload: NotificationEmailJobPayload,
  deps: ProcessNotificationEmailDeps,
): Promise<NotificationEmailOutcome> {
  if (!deps.notificationEmailsEnabled || !deps.apiKey || !deps.emailFrom) {
    return { sentCount: 0, failedCount: 0, skippedReason: "disabled" };
  }

  const payload = notificationEmailJobSchema.parse(rawPayload);
  const nowMs = Date.now();

  const loaded = await withTenantContext(
    deps.db,
    { workspaceId: payload.workspaceId, userId: payload.authorId },
    async (_tx, client) => {
      const msgRes = await client.query<{
        id: string;
        workspace_id: string;
        channel_id: string;
        author_id: string;
        kind: string;
        body: string;
        seq: string | number;
        deleted_at: Date | null;
        is_one_time_view: boolean;
        ephemeral_expires_at: Date | null;
        channel_type: string;
        channel_name: string | null;
        workspace_name: string;
        author_display_name: string;
      }>(
        `SELECT m.id,
                m.workspace_id,
                m.channel_id,
                m.author_id,
                m.kind,
                m.body,
                m.seq,
                m.deleted_at,
                m.is_one_time_view,
                m.ephemeral_expires_at,
                c.type AS channel_type,
                c.name AS channel_name,
                w.name AS workspace_name,
                u.display_name AS author_display_name
         FROM messages m
         JOIN channels c ON c.id = m.channel_id
         JOIN workspaces w ON w.id = m.workspace_id
         JOIN users u ON u.id = m.author_id
         WHERE m.id = $1 AND m.workspace_id = $2`,
        [payload.messageId, payload.workspaceId],
      );

      const message = msgRes.rows[0];
      if (
        !message ||
        message.deleted_at !== null ||
        message.is_one_time_view ||
        message.ephemeral_expires_at !== null ||
        message.kind !== "user" ||
        message.channel_type === "dm"
      ) {
        return {
          message: null,
          attachments: [],
          bodyPreview: "",
          candidates: [] as Array<CandidateRow & { canRead: boolean }>,
        };
      }

      const attRes = await client.query<{ file_name: string }>(
        `SELECT file_name
         FROM attachments
         WHERE message_id = $1 AND workspace_id = $2
         ORDER BY created_at ASC`,
        [payload.messageId, payload.workspaceId],
      );
      const attachments = attRes.rows.map((r) => r.file_name);

      // Resolve any raw UUID mentions in body to display names
      const bodyMentionIds = new Set<string>(payload.mentionedUserIds);
      for (const match of message.body.matchAll(UUID_MENTION_RE)) {
        const uid = (match[1] ?? match[2])?.toLowerCase();
        if (uid) bodyMentionIds.add(uid);
      }
      const mentionNames = new Map<string, string>();
      if (bodyMentionIds.size > 0) {
        const namesRes = await client.query<{ id: string; display_name: string }>(
          `SELECT id, display_name FROM users WHERE id = ANY($1::uuid[])`,
          [Array.from(bodyMentionIds)],
        );
        for (const r of namesRes.rows) {
          mentionNames.set(r.id.toLowerCase(), r.display_name);
        }
      }
      const publicLinksMap = await resolvePublicChannelLinks(client, payload.workspaceId, [
        message.body,
      ]);
      const publicLinks = pickChannelLinksForBody(message.body, publicLinksMap);
      const bodyWithChannelLinks = formatChannelLinksInText(message.body, publicLinks);
      const bodyPreview = bodyWithChannelLinks.replace(
        UUID_MENTION_RE,
        (_full, g1?: string, g2?: string) => {
          const id = (g1 ?? g2 ?? "").toLowerCase();
          const name = mentionNames.get(id);
          return name ? `@${name}` : "@user";
        },
      );

      const needAllChannelMembers = payload.hasHere || payload.isAnnouncementPost;
      const candRes = needAllChannelMembers
        ? await client.query<CandidateRow>(
            `SELECT wm.user_id,
                    u.email,
                    u.display_name,
                    u.email_verified_at,
                    u.deleted_at,
                    wm.role,
                    wm.guest_expires_at,
                    (cm.user_id IS NOT NULL) AS in_channel,
                    m_read.seq AS last_read_seq
             FROM workspace_members wm
             JOIN users u ON u.id = wm.user_id
             LEFT JOIN channel_members cm
               ON cm.workspace_id = wm.workspace_id
              AND cm.channel_id = $2
              AND cm.user_id = wm.user_id
             LEFT JOIN messages m_read ON m_read.id = cm.last_read_message_id
             WHERE wm.workspace_id = $1
               AND (cm.user_id IS NOT NULL OR wm.user_id = ANY($3::uuid[]))`,
            [payload.workspaceId, payload.channelId, payload.mentionedUserIds],
          )
        : payload.mentionedUserIds.length > 0
          ? await client.query<CandidateRow>(
              `SELECT wm.user_id,
                      u.email,
                      u.display_name,
                      u.email_verified_at,
                      u.deleted_at,
                      wm.role,
                      wm.guest_expires_at,
                      (cm.user_id IS NOT NULL) AS in_channel,
                      m_read.seq AS last_read_seq
               FROM workspace_members wm
               JOIN users u ON u.id = wm.user_id
               LEFT JOIN channel_members cm
                 ON cm.workspace_id = wm.workspace_id
                AND cm.channel_id = $2
                AND cm.user_id = wm.user_id
               LEFT JOIN messages m_read ON m_read.id = cm.last_read_message_id
               WHERE wm.workspace_id = $1
                 AND wm.user_id = ANY($3::uuid[])`,
              [payload.workspaceId, payload.channelId, payload.mentionedUserIds],
            )
          : { rows: [] as CandidateRow[] };

      const candidates: Array<CandidateRow & { canRead: boolean }> = [];
      for (const row of candRes.rows) {
        if (message.channel_type !== "public" && !row.in_channel) {
          candidates.push({ ...row, canRead: false });
          continue;
        }
        const access = await canAccessChannel(
          client,
          { userId: row.user_id, workspaceRole: row.role },
          payload.channelId,
          "read",
        );
        candidates.push({ ...row, canRead: access.allowed });
      }

      return { message, attachments, bodyPreview, candidates };
    },
  );

  if (!loaded.message) {
    return { sentCount: 0, failedCount: 0, skippedReason: "message_unavailable" };
  }

  const mentionedSet = new Set(payload.mentionedUserIds);
  const offlineNeededIds = new Set<string>();
  for (const c of loaded.candidates) {
    if (mentionedSet.has(c.user_id) || (payload.hasHere && c.in_channel)) {
      offlineNeededIds.add(c.user_id);
    }
  }

  const onlineUserIds = new Set<string>();
  const offlineCheckList = Array.from(offlineNeededIds);
  for (let i = 0; i < offlineCheckList.length; i += WS_PRESENCE_SNAPSHOT_LIMIT) {
    const chunk = offlineCheckList.slice(i, i + WS_PRESENCE_SNAPSHOT_LIMIT);
    const onlineChunk = await getWorkspaceOnlineUsers(deps.valkey, chunk, nowMs);
    for (const uid of onlineChunk) {
      onlineUserIds.add(uid);
    }
  }

  const msgSeq = Number(loaded.message.seq);
  const preFiltered: CandidateRow[] = [];
  for (const cand of loaded.candidates) {
    if (cand.user_id === payload.authorId) continue;
    if (!cand.email_verified_at) continue;
    if (cand.deleted_at !== null) continue;
    if (cand.guest_expires_at !== null && new Date(cand.guest_expires_at).getTime() <= nowMs) {
      continue;
    }
    if (!cand.canRead) continue;
    if (cand.last_read_seq !== null && Number(cand.last_read_seq) >= msgSeq) continue;

    const isDirectMentionOffline =
      mentionedSet.has(cand.user_id) && !onlineUserIds.has(cand.user_id);
    const isHereOffline = payload.hasHere && cand.in_channel && !onlineUserIds.has(cand.user_id);
    const isAnnouncementMember = payload.isAnnouncementPost && cand.in_channel;

    if (isDirectMentionOffline || isHereOffline || isAnnouncementMember) {
      preFiltered.push(cand);
    }
  }

  // channel_notification_preferences RLS requires app_current_user_id() === user_id
  const recipientsByUserId = new Map<string, CandidateRow>();
  for (const cand of preFiltered) {
    if (recipientsByUserId.has(cand.user_id)) continue;
    const isMuted = await withTenantContext(
      deps.db,
      { workspaceId: payload.workspaceId, userId: cand.user_id },
      async (_tx, client) => {
        const prefRes = await client.query<{ level: string; muted_until: Date | null }>(
          `SELECT level, muted_until
           FROM channel_notification_preferences
           WHERE channel_id = $1 AND user_id = $2`,
          [payload.channelId, cand.user_id],
        );
        const pref = prefRes.rows[0];
        if (!pref) return false;
        if (pref.level === "nothing") return true;
        if (pref.level === "muted") {
          return !pref.muted_until || new Date(pref.muted_until).getTime() > nowMs;
        }
        if (pref.muted_until !== null && new Date(pref.muted_until).getTime() > nowMs) return true;
        return false;
      },
    );
    if (!isMuted) {
      recipientsByUserId.set(cand.user_id, cand);
    }
  }

  const recipients = Array.from(recipientsByUserId.values());
  if (recipients.length === 0) {
    return { sentCount: 0, failedCount: 0, skippedReason: "no_eligible_recipients" };
  }

  const { subject, text, html } = renderNotificationEmail({
    senderName: loaded.message.author_display_name,
    workspaceName: loaded.message.workspace_name,
    channelName: loaded.message.channel_name ?? "channel",
    messagePreview: loaded.bodyPreview,
    attachmentNames: loaded.attachments,
    openUrl: `${deps.webOrigin}/w/${payload.workspaceId}/c/${payload.channelId}`,
  });

  const minIntervalMs = deps.minSendIntervalMs ?? DEFAULT_MIN_SEND_INTERVAL_MS;
  let sentCount = 0;
  let failedCount = 0;

  for (let i = 0; i < recipients.length; i += 1) {
    const recipient = recipients[i]!;
    if (i > 0 && minIntervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, minIntervalMs));
    }
    try {
      await sendResendEmail({
        apiKey: deps.apiKey,
        emailFrom: deps.emailFrom,
        to: recipient.email,
        subject,
        text,
        html,
        idempotencyKey: `${payload.messageId}-${recipient.user_id}`,
        emailType: "notification_email",
        fetchFn: deps.fetchFn,
        timeoutMs: deps.timeoutMs,
        retryDelayMs: deps.retryDelayMs,
        logger: deps.logger,
      });
      sentCount += 1;
    } catch (err) {
      failedCount += 1;
      deps.logger?.warn?.(
        {
          messageId: payload.messageId,
          userId: recipient.user_id,
          reason: err instanceof Error ? err.message : "send_failed",
        },
        "Failed to send notification email to recipient",
      );
    }
  }

  return { sentCount, failedCount };
}

export interface CreateNotificationEmailWorkerOptions {
  db: Pool;
  valkey: Redis;
  connection: Redis;
  apiKey?: string;
  emailFrom?: string;
  webOrigin: string;
  notificationEmailsEnabled: boolean;
  fetchFn?: typeof fetch;
  logger?: WorkerLogger & ResendEmailLogger;
  concurrency?: number;
  autorun?: boolean;
}

export function createNotificationEmailWorker(
  options: CreateNotificationEmailWorkerOptions,
): Worker<NotificationEmailJobPayload> {
  const worker = new Worker<NotificationEmailJobPayload>(
    NOTIFICATION_EMAIL_QUEUE_NAME,
    async (job: Job<NotificationEmailJobPayload>) => {
      return processNotificationEmailJob(job.data, {
        db: options.db,
        valkey: options.valkey,
        apiKey: options.apiKey,
        emailFrom: options.emailFrom,
        webOrigin: options.webOrigin,
        notificationEmailsEnabled: options.notificationEmailsEnabled,
        fetchFn: options.fetchFn,
        logger: options.logger,
      });
    },
    {
      connection: options.connection,
      concurrency: options.concurrency ?? 2,
      autorun: options.autorun ?? true,
      ...BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS,
    },
  );

  attachWorkerErrorHandler(worker, NOTIFICATION_EMAIL_QUEUE_NAME, options.logger);

  worker.on("failed", (job, err) => {
    options.logger?.error?.(
      { jobId: job?.id, messageId: job?.data?.messageId, err },
      "Notification email BullMQ job failed",
    );
  });

  return worker;
}
