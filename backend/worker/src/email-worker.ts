import nodemailer from "nodemailer";
import { Worker, type Job } from "bullmq";
import type { Redis } from "ioredis";
import { attachWorkerErrorHandler, BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS } from "./bullmq.js";
import {
  EMAIL_DELIVERY_QUEUE_NAME,
  emailDeliveryJobSchema,
  renderPasswordResetEmail,
  renderVerificationEmail,
  renderWorkspaceInviteEmail,
  type EmailDeliveryJobPayload,
} from "@empulz/shared";
export {
  renderPasswordResetEmail,
  renderVerificationEmail,
  renderWorkspaceInviteEmail,
} from "@empulz/shared";

export interface EmailWorkerLogger {
  info?: (obj: unknown, msg?: string) => void;
  warn?: (obj: unknown, msg: string) => void;
  error: (obj: unknown, msg: string) => void;
}

export interface EmailMailTransport {
  sendMail(options: {
    from: string;
    to: string;
    subject: string;
    text: string;
    html: string;
  }): Promise<unknown>;
  close?: () => void;
}

export interface CreateEmailWorkerOptions {
  connection: Redis;
  mailpitHost?: string;
  mailpitPort?: number;
  emailFrom?: string;
  transport?: EmailMailTransport;
  logger?: EmailWorkerLogger;
  concurrency?: number;
  autorun?: boolean;
}

export async function processEmailDeliveryJob(
  rawPayload: EmailDeliveryJobPayload,
  deps: { transport: EmailMailTransport; emailFrom: string; logger?: EmailWorkerLogger },
): Promise<{ delivered: boolean }> {
  const payload = emailDeliveryJobSchema.parse(rawPayload);
  if (payload.type === "verify_email") {
    const emailContent = renderVerificationEmail({
      displayName: payload.displayName,
      verificationUrl: payload.verificationUrl,
    });
    await deps.transport.sendMail({
      from: deps.emailFrom,
      to: payload.email,
      subject: emailContent.subject,
      text: emailContent.text,
      html: emailContent.html,
    });
    deps.logger?.info?.({ type: payload.type }, "Processed verification email job");
    return { delivered: true };
  }

  if (payload.type === "reset_password") {
    const emailContent = renderPasswordResetEmail({
      displayName: payload.displayName,
      resetUrl: payload.resetUrl,
    });
    await deps.transport.sendMail({
      from: deps.emailFrom,
      to: payload.email,
      subject: emailContent.subject,
      text: emailContent.text,
      html: emailContent.html,
    });
    deps.logger?.info?.({ type: payload.type }, "Processed password reset email job");
    return { delivered: true };
  }

  if (payload.type === "workspace_invite") {
    const emailContent = renderWorkspaceInviteEmail({
      workspaceName: payload.workspaceName,
      inviterName: payload.inviterName,
      role: payload.role,
      inviteUrl: payload.inviteUrl,
    });
    await deps.transport.sendMail({
      from: deps.emailFrom,
      to: payload.email,
      subject: emailContent.subject,
      text: emailContent.text,
      html: emailContent.html,
    });
    deps.logger?.info?.({ type: payload.type }, "Processed workspace invite email job");
    return { delivered: true };
  }

  return { delivered: false };
}

/**
 * Builds the BullMQ worker that sends verification and password-reset emails over Mailpit SMTP.
 */
export function createEmailDeliveryWorker(
  options: CreateEmailWorkerOptions,
): Worker<EmailDeliveryJobPayload> {
  const host = options.mailpitHost ?? process.env.MAILPIT_HOST ?? "127.0.0.1";
  const port = options.mailpitPort ?? (Number(process.env.MAILPIT_SMTP_PORT) || 1025);
  const emailFrom = options.emailFrom ?? process.env.EMAIL_FROM ?? "noreply@empulz.local";

  const transport: EmailMailTransport =
    options.transport ??
    nodemailer.createTransport({
      host,
      port,
      secure: false,
    });

  const worker = new Worker<EmailDeliveryJobPayload>(
    EMAIL_DELIVERY_QUEUE_NAME,
    async (job: Job<EmailDeliveryJobPayload>) => {
      return processEmailDeliveryJob(job.data, {
        transport,
        emailFrom,
        logger: options.logger,
      });
    },
    {
      connection: options.connection,
      concurrency: options.concurrency ?? 5,
      autorun: options.autorun ?? true,
      ...BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS,
    },
  );

  attachWorkerErrorHandler(worker, EMAIL_DELIVERY_QUEUE_NAME, options.logger);

  worker.on("failed", (job, err) => {
    options.logger?.error(
      { jobId: job?.id, type: job?.data?.type, err },
      "Email delivery BullMQ job failed",
    );
  });

  return worker;
}
