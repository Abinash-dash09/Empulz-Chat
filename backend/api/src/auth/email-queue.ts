import crypto from "node:crypto";
import { Queue, type JobsOptions } from "bullmq";
import {
  EMAIL_DELIVERY_QUEUE_NAME,
  emailDeliveryJobSchema,
  renderPasswordResetEmail,
  renderVerificationEmail,
  renderWorkspaceInviteEmail,
  type EmailDeliveryJobPayload,
} from "@empulz/shared";
import {
  attachQueueErrorHandler,
  closeBullMqResources,
  createBullMqValkeyClient,
  runBullMqOp,
} from "../realtime/valkey.js";

export const DEFAULT_EMAIL_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: {
    type: "exponential",
    delay: 1_000,
  },
  removeOnComplete: true,
  removeOnFail: 100,
};

export interface EmailDispatcher {
  enqueue(payload: EmailDeliveryJobPayload): Promise<void>;
  close?: () => Promise<void>;
}

const RESEND_API_URL = "https://api.resend.com/emails";
const RESEND_TIMEOUT_MS = 10_000;
const RESEND_MAX_RETRIES = 2;

export interface ResendEmailLogger {
  warn?: (obj: unknown, msg?: string) => void;
  error?: (obj: unknown, msg?: string) => void;
}

function renderEmailFromPayload(payload: EmailDeliveryJobPayload): {
  subject: string;
  text: string;
  html: string;
} {
  if (payload.type === "verify_email") {
    return renderVerificationEmail({
      displayName: payload.displayName,
      verificationUrl: payload.verificationUrl,
    });
  }
  if (payload.type === "reset_password") {
    return renderPasswordResetEmail({
      displayName: payload.displayName,
      resetUrl: payload.resetUrl,
    });
  }
  return renderWorkspaceInviteEmail({
    workspaceName: payload.workspaceName,
    inviterName: payload.inviterName,
    role: payload.role,
    inviteUrl: payload.inviteUrl,
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status >= 500;
}

export async function sendResendEmail(params: {
  apiKey: string;
  emailFrom: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string;
  emailType: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
  logger?: ResendEmailLogger;
}): Promise<void> {
  const fetchFn = params.fetchFn ?? fetch;
  const timeoutMs = params.timeoutMs ?? RESEND_TIMEOUT_MS;
  const retryDelayMs = params.retryDelayMs ?? 250;
  const body = JSON.stringify({
    from: params.emailFrom,
    to: params.to,
    subject: params.subject,
    text: params.text,
    html: params.html,
  });

  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= RESEND_MAX_RETRIES; attempt += 1) {
    if (attempt > 0 && retryDelayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs * attempt));
    }
    try {
      const res = await fetchFn(RESEND_API_URL, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${params.apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": params.idempotencyKey,
        },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (res.ok) {
        return;
      }
      const err = new Error(`Resend email delivery failed with status ${res.status}`);
      if (!isRetryableStatus(res.status)) {
        params.logger?.error?.(
          { status: res.status, emailType: params.emailType, attempt: attempt + 1 },
          "Resend email delivery rejected",
        );
        throw err;
      }
      lastError = err;
      params.logger?.warn?.(
        { status: res.status, emailType: params.emailType, attempt: attempt + 1 },
        "Resend email delivery retryable error",
      );
    } catch (err) {
      if (
        err instanceof Error &&
        err.message.startsWith("Resend email delivery failed with status 4") &&
        !err.message.endsWith("429")
      ) {
        throw err;
      }
      lastError = err instanceof Error ? err : new Error("Resend email delivery failed");
      params.logger?.warn?.(
        { emailType: params.emailType, attempt: attempt + 1, reason: lastError.name },
        "Resend email delivery network or timeout error",
      );
    }
  }

  throw lastError ?? new Error("Resend email delivery failed");
}

/**
 * Creates a direct HTTPS EmailDispatcher backed by the Resend API (no Redis/worker required).
 */
export function createResendEmailDispatcher(options: {
  apiKey: string;
  emailFrom: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
  logger?: ResendEmailLogger;
}): EmailDispatcher {
  return {
    async enqueue(rawPayload: EmailDeliveryJobPayload): Promise<void> {
      const payload = emailDeliveryJobSchema.parse(rawPayload);
      const { subject, text, html } = renderEmailFromPayload(payload);
      await sendResendEmail({
        apiKey: options.apiKey,
        emailFrom: options.emailFrom,
        to: payload.email,
        subject,
        text,
        html,
        idempotencyKey: crypto.randomUUID(),
        emailType: payload.type,
        fetchFn: options.fetchFn,
        timeoutMs: options.timeoutMs,
        retryDelayMs: options.retryDelayMs,
        logger: options.logger,
      });
    },
  };
}

/**
 * Creates a BullMQ Queue and dispatcher for outbound transactional emails.
 */
export function createBullMqEmailDispatcher(valkeyUrl: string): EmailDispatcher {
  const connection = createBullMqValkeyClient(valkeyUrl);

  const queue = new Queue<EmailDeliveryJobPayload>(EMAIL_DELIVERY_QUEUE_NAME, {
    connection,
    defaultJobOptions: DEFAULT_EMAIL_JOB_OPTIONS,
  });
  attachQueueErrorHandler(queue);

  return {
    async enqueue(payload: EmailDeliveryJobPayload): Promise<void> {
      const jobName = payload.type === "reset_password" ? "reset-password" : "verify-email";
      await runBullMqOp(connection, "email enqueue", () => queue.add(jobName, payload));
    },
    async close(): Promise<void> {
      await closeBullMqResources([queue], connection);
    },
  };
}
