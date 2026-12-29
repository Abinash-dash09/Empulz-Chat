import { fileURLToPath } from "node:url";
import pg from "pg";
import type { Queue, Worker } from "bullmq";
import { isRedisTlsUrl, type ServerEnv } from "@empulz/shared";
import {
  createErrorReporter,
  createStorageService,
  createTracer,
  getConfig,
} from "@empulz/api/integrations";
import {
  createBullMqConnection,
  createThrottledErrorLogger,
  createWorkerValkeyClient,
} from "./bullmq.js";
import {
  createAccountPurgeWorker,
  createCalendarDigestWorker,
  createCalendarReminderWorker,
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
  registerAccountPurgeCron,
  registerCalendarDigestCron,
  registerCalendarReminderCron,
} from "./worker.js";
import {
  createEphemeralPurgeWorker,
  registerEphemeralPurgeCron,
} from "./ephemeral-purge-worker.js";
import { createGuestExpiryWorker, registerGuestExpiryCron } from "./guest-expiry-worker.js";
import { createAnalyticsRollupWorker, registerAnalyticsRollupCron } from "./analytics-worker.js";
import { createWorkspaceImporterWorker } from "./importer-worker.js";
import { createNotificationEmailWorker } from "./notification-email-worker.js";

export {
  createAccountPurgeWorker,
  createAnalyticsRollupWorker,
  createCalendarDigestWorker,
  createCalendarReminderWorker,
  createDataExportWorker,
  createEmailDeliveryWorker,
  createEphemeralPurgeWorker,
  createGenericUnfurlWorker,
  createGitHubUnfurlWorker,
  createGoogleCalendarSyncWorker,
  createGoogleDriveUnfurlWorker,
  createGuestExpiryWorker,
  createMediaProcessingWorker,
  createMessageReminderWorker,
  createPushNotificationWorker,
  createScheduledMessageWorker,
  createWorkspaceExportWorker,
  createWorkspaceImporterWorker,
  registerAccountPurgeCron,
  registerAnalyticsRollupCron,
  registerCalendarDigestCron,
  registerCalendarReminderCron,
  registerEphemeralPurgeCron,
  registerGuestExpiryCron,
};

function serializeLogData(obj: unknown): unknown {
  if (obj instanceof Error) {
    return {
      name: obj.name,
      message: obj.message,
      stack: obj.stack,
    };
  }
  return obj;
}

function writeLog(level: "info" | "warn" | "error", msg: string, obj?: unknown): void {
  const line =
    JSON.stringify({ level, msg, data: serializeLogData(obj), ts: new Date().toISOString() }) +
    "\n";
  if (level === "error") {
    process.stderr.write(line);
  } else {
    process.stdout.write(line);
  }
}

function isLocalhostHostname(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, "").toLowerCase();
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "::1";
}

export function validateWorkerValkeyConfig(
  config: Pick<ServerEnv, "NODE_ENV" | "REDIS_ENABLED" | "VALKEY_URL">,
  rawValkeyUrl?: string,
): void {
  if (!config.REDIS_ENABLED) return;
  if (config.NODE_ENV !== "production") return;

  if (!rawValkeyUrl || rawValkeyUrl.trim() === "") {
    throw new Error(
      "VALKEY_URL is required in production when REDIS_ENABLED=true (must be a non-localhost rediss:// URL)",
    );
  }
  const candidate = config.VALKEY_URL.trim();
  if (!isRedisTlsUrl(candidate)) {
    throw new Error("VALKEY_URL must use rediss:// (TLS) in production when REDIS_ENABLED=true");
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("VALKEY_URL is invalid");
  }
  if (isLocalhostHostname(parsed.hostname)) {
    throw new Error("VALKEY_URL must not point to localhost in production when REDIS_ENABLED=true");
  }
}

export function shouldStartEmailWorker(
  config: Pick<ServerEnv, "NODE_ENV" | "RESEND_API_KEY">,
): boolean {
  return config.NODE_ENV !== "production" && !config.RESEND_API_KEY;
}

export async function startWorker() {
  const config = getConfig();
  validateWorkerValkeyConfig(config, process.env.VALKEY_URL);

  const db = new pg.Pool({
    connectionString: config.DATABASE_URL,
    max: config.DB_POOL_MAX ?? 5,
  });

  const throttledInfraLog = createThrottledErrorLogger((err, label) => {
    writeLog("error", `${label} connection error (will reconnect)`, err);
  });

  db.on("error", (err) => {
    throttledInfraLog(err, "Worker Postgres pool");
  });

  if (!config.REDIS_ENABLED) {
    writeLog("info", "Empulz Worker started in idle mode (REDIS_ENABLED=false).");
    const keepAlive = setInterval(() => {}, 60_000);

    let isShuttingDown = false;
    async function shutdown(signal: string) {
      if (isShuttingDown) return;
      isShuttingDown = true;
      writeLog("info", `Received ${signal}, shutting down worker...`);
      clearInterval(keepAlive);
      try {
        await db.end();
        process.exit(0);
      } catch (err) {
        writeLog("error", "Worker shutdown error", err);
        process.exit(1);
      }
    }

    process.on("SIGTERM", () => void shutdown("SIGTERM"));
    process.on("SIGINT", () => void shutdown("SIGINT"));

    return {
      db,
      shutdown,
    };
  }

  const tracer = createTracer({
    endpoint: config.OTEL_EXPORTER_OTLP_ENDPOINT,
    serviceName: config.OTEL_SERVICE_NAME ?? "empulz-worker",
  });
  const errorReporter = createErrorReporter({
    dsn: config.SENTRY_DSN,
    serviceName: config.OTEL_SERVICE_NAME ?? "empulz-worker",
    logger: {
      error: (obj, msg) => writeLog("error", msg, obj),
    },
  });

  const valkey = createWorkerValkeyClient(config.VALKEY_URL);
  valkey.on("error", (err) => throttledInfraLog(err, "Worker Valkey"));

  const queueConnection = createBullMqConnection(config.VALKEY_URL);
  queueConnection.on("error", (err) => throttledInfraLog(err, "Worker BullMQ Redis"));

  const workerLogger = {
    info: (obj: unknown, msg?: string) => writeLog("info", msg ?? "", obj),
    warn: (obj: unknown, msg?: string) => writeLog("warn", msg ?? "", obj),
    error: (obj: unknown, msg?: string) => writeLog("error", msg ?? "", obj),
  };

  const storageService = createStorageService({ config, valkey });

  const githubWorker = createGitHubUnfurlWorker({
    db,
    valkey,
    connection: queueConnection,
    encryptionKey: config.APP_ENCRYPTION_KEY,
    logger: workerLogger,
  });

  const calendarWorker = createGoogleCalendarSyncWorker({
    db,
    valkey,
    connection: queueConnection,
    encryptionKey: config.APP_ENCRYPTION_KEY,
    googleClientId: config.GOOGLE_CLIENT_ID,
    googleClientSecret: config.GOOGLE_CLIENT_SECRET,
    logger: workerLogger,
  });

  let emailWorker: Worker | null = null;
  if (shouldStartEmailWorker(config)) {
    emailWorker = createEmailDeliveryWorker({
      connection: queueConnection,
      mailpitHost: config.MAILPIT_HOST,
      mailpitPort: config.MAILPIT_SMTP_PORT,
      emailFrom: config.EMAIL_FROM,
      logger: workerLogger,
    });
  } else {
    writeLog(
      "info",
      "Skipping Mailpit email_delivery worker (handled by API via Resend / production mode).",
    );
  }

  const pushWorker = createPushNotificationWorker({
    db,
    connection: queueConnection,
    vapidPublicKey: config.VAPID_PUBLIC_KEY,
    vapidPrivateKey: config.VAPID_PRIVATE_KEY,
    vapidSubject: config.VAPID_SUBJECT,
    logger: workerLogger,
  });

  const gdriveWorker = createGoogleDriveUnfurlWorker({
    db,
    valkey,
    connection: queueConnection,
    apiKey: config.GOOGLE_DRIVE_API_KEY,
    logger: workerLogger,
  });

  const dataExportWorker = createDataExportWorker({
    db,
    valkey,
    config,
    storageService,
    connection: queueConnection,
    logger: workerLogger,
  });

  const reminderWorker = createMessageReminderWorker({
    db,
    valkey,
    connection: queueConnection,
    logger: workerLogger,
  });

  const mediaWorker = createMediaProcessingWorker({
    db,
    config,
    valkey,
    storageService,
    connection: queueConnection,
    logger: workerLogger,
  });

  const genericUnfurlWorker = createGenericUnfurlWorker({
    db,
    valkey,
    connection: queueConnection,
    logger: workerLogger,
  });

  const workspaceExportWorker = createWorkspaceExportWorker({
    db,
    valkey,
    config,
    storageService,
    connection: queueConnection,
    logger: workerLogger,
  });

  const accountPurgeWorker = createAccountPurgeWorker({
    db,
    connection: queueConnection,
    logger: workerLogger,
  });

  const scheduledMessageWorker = createScheduledMessageWorker({
    db,
    valkey,
    connection: queueConnection,
    logger: workerLogger,
  });

  const calendarReminderWorker = createCalendarReminderWorker({
    db,
    valkey,
    connection: queueConnection,
    logger: workerLogger,
  });

  const calendarDigestWorker = createCalendarDigestWorker({
    db,
    valkey,
    connection: queueConnection,
    logger: workerLogger,
  });

  const ephemeralPurgeWorker = createEphemeralPurgeWorker({
    db,
    connection: queueConnection,
    logger: workerLogger,
  });

  const guestExpiryWorker = createGuestExpiryWorker({
    db,
    connection: queueConnection,
    valkey,
    logger: workerLogger,
  });

  const analyticsRollupWorker = createAnalyticsRollupWorker({
    db,
    connection: queueConnection,
    logger: workerLogger,
  });

  const importerWorker = createWorkspaceImporterWorker({
    db,
    valkey,
    connection: queueConnection,
    storageService,
    logger: workerLogger,
  });

  const notificationEmailWorker = createNotificationEmailWorker({
    db,
    valkey,
    connection: queueConnection,
    apiKey: config.RESEND_API_KEY,
    emailFrom: config.EMAIL_FROM,
    webOrigin: config.WEB_ORIGIN,
    notificationEmailsEnabled: Boolean(config.NOTIFICATION_EMAILS_ENABLED),
    logger: workerLogger,
  });

  const cronQueues: Queue[] = await Promise.all([
    registerAccountPurgeCron(queueConnection),
    registerCalendarReminderCron(queueConnection),
    registerCalendarDigestCron(queueConnection),
    registerEphemeralPurgeCron(queueConnection),
    registerGuestExpiryCron(queueConnection),
    registerAnalyticsRollupCron(queueConnection),
  ]);

  const workers: Worker[] = [
    githubWorker,
    calendarWorker,
    ...(emailWorker ? [emailWorker] : []),
    pushWorker,
    gdriveWorker,
    dataExportWorker,
    reminderWorker,
    mediaWorker,
    genericUnfurlWorker,
    workspaceExportWorker,
    accountPurgeWorker,
    scheduledMessageWorker,
    calendarReminderWorker,
    calendarDigestWorker,
    ephemeralPurgeWorker,
    guestExpiryWorker,
    analyticsRollupWorker,
    importerWorker,
    notificationEmailWorker,
  ];

  for (const w of workers) {
    const jobSpans = new Map<string, ReturnType<typeof tracer.startSpan>>();
    w.on("active", (job) => {
      if (job.id) {
        jobSpans.set(
          job.id,
          tracer.startSpan("bullmq.job", { "bullmq.queue": w.name, "bullmq.job_id": job.id }),
        );
      }
    });
    w.on("completed", (job) => {
      if (job.id) {
        jobSpans.get(job.id)?.end();
        jobSpans.delete(job.id);
      }
    });
    w.on("failed", (job, err) => {
      if (job?.id) {
        jobSpans.get(job.id)?.end(err);
        jobSpans.delete(job.id);
      }
      void errorReporter.captureException(err, {
        source: "worker",
        jobName: w.name,
      });
    });
  }

  writeLog("info", `Empulz Chat workers started (${workers.length} queues active).`);

  let shuttingDown = false;
  async function shutdown(signal: string) {
    if (shuttingDown) return;
    shuttingDown = true;
    writeLog("info", `Shutting down worker on ${signal}`);

    const forceTimer = setTimeout(() => {
      writeLog("error", "Worker graceful shutdown timed out after 10s");
      process.exit(1);
    }, 10_000);
    forceTimer.unref();

    try {
      await Promise.all([...workers.map((w) => w.close()), ...cronQueues.map((q) => q.close())]);
      if (queueConnection.status === "ready") {
        await queueConnection.quit();
      } else {
        queueConnection.disconnect();
      }
      if (valkey.status === "ready") {
        await valkey.quit();
      } else {
        valkey.disconnect();
      }
      await db.end();
      process.exit(0);
    } catch (err) {
      writeLog("error", "Worker shutdown error", err);
      process.exit(1);
    }
  }

  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  return {
    workers,
    cronQueues,
    githubWorker,
    gdriveWorker,
    calendarWorker,
    emailWorker,
    pushWorker,
    dataExportWorker,
    reminderWorker,
    workspaceExportWorker,
    accountPurgeWorker,
    scheduledMessageWorker,
    calendarReminderWorker,
    calendarDigestWorker,
    ephemeralPurgeWorker,
    guestExpiryWorker,
    analyticsRollupWorker,
    importerWorker,
    notificationEmailWorker,
    db,
    valkey,
    queueConnection,
    shutdown,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startWorker().catch((err) => {
    writeLog("error", "Fatal worker startup error", err);
    process.exit(1);
  });
}
