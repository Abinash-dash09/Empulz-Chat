import { Queue, type JobsOptions } from "bullmq";
import { NOTIFICATION_EMAIL_QUEUE_NAME, type NotificationEmailJobPayload } from "@empulz/shared";
import {
  attachQueueErrorHandler,
  closeBullMqResources,
  createBullMqValkeyClient,
  runBullMqOp,
} from "../realtime/valkey.js";

export const NOTIFICATION_EMAIL_DELAY_MS = 5 * 60 * 1000;

export const DEFAULT_NOTIFICATION_EMAIL_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: {
    type: "exponential",
    delay: 2_000,
  },
  removeOnComplete: true,
  removeOnFail: 100,
};

export interface NotificationEmailDispatcher {
  enqueue(payload: NotificationEmailJobPayload): Promise<void>;
  close?: () => Promise<void>;
}

/**
 * Creates a BullMQ Queue and dispatcher for delayed channel notification emails.
 */
export function createBullMqNotificationEmailDispatcher(
  valkeyUrl: string,
): NotificationEmailDispatcher {
  const connection = createBullMqValkeyClient(valkeyUrl);

  const queue = new Queue<NotificationEmailJobPayload>(NOTIFICATION_EMAIL_QUEUE_NAME, {
    connection,
    defaultJobOptions: DEFAULT_NOTIFICATION_EMAIL_JOB_OPTIONS,
  });
  attachQueueErrorHandler(queue);

  return {
    async enqueue(payload: NotificationEmailJobPayload): Promise<void> {
      await runBullMqOp(connection, "notification-email enqueue", () =>
        queue.add("notification_email", payload, {
          jobId: `notify-mail-${payload.messageId}`,
          delay: NOTIFICATION_EMAIL_DELAY_MS,
        }),
      );
    },
    async close(): Promise<void> {
      await closeBullMqResources([queue], connection);
    },
  };
}
