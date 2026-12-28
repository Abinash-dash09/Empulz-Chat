import { Queue, type JobsOptions } from "bullmq";
import { MESSAGE_REMINDER_QUEUE_NAME, type MessageReminderJobPayload } from "@empulz/shared";
import {
  attachQueueErrorHandler,
  closeBullMqResources,
  createBullMqValkeyClient,
  runBullMqOp,
} from "../realtime/valkey.js";

export const DEFAULT_REMINDER_JOB_OPTIONS: JobsOptions = {
  attempts: 3,
  backoff: {
    type: "exponential",
    delay: 2_000,
  },
  removeOnComplete: true,
  removeOnFail: 100,
};

export interface ReminderDispatcher {
  enqueueDelayed(payload: MessageReminderJobPayload, delayMs: number): Promise<string>;
  cancelJob(jobId: string): Promise<void>;
  close?: () => Promise<void>;
}

/**
 * Creates a BullMQ Queue and dispatcher for delayed message reminder jobs.
 */
export function createBullMqReminderDispatcher(valkeyUrl: string): ReminderDispatcher {
  const connection = createBullMqValkeyClient(valkeyUrl);

  const queue = new Queue<MessageReminderJobPayload>(MESSAGE_REMINDER_QUEUE_NAME, {
    connection,
    defaultJobOptions: DEFAULT_REMINDER_JOB_OPTIONS,
  });
  attachQueueErrorHandler(queue);

  return {
    async enqueueDelayed(payload: MessageReminderJobPayload, delayMs: number): Promise<string> {
      const jobId = `reminder-${payload.reminderId}`;
      const job = await runBullMqOp(connection, "reminder enqueueDelayed", () =>
        queue.add("message-reminder", payload, {
          jobId,
          delay: Math.max(0, delayMs),
        }),
      );
      return job.id ?? jobId;
    },
    async cancelJob(jobId: string): Promise<void> {
      await runBullMqOp(connection, "reminder cancelJob", async () => {
        const job = await queue.getJob(jobId);
        if (job) {
          await job.remove();
        }
      });
    },
    async close(): Promise<void> {
      await closeBullMqResources([queue], connection);
    },
  };
}
