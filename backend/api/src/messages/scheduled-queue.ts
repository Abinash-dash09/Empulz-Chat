import { Queue } from "bullmq";
import { SCHEDULED_MESSAGE_QUEUE_NAME, type ScheduledMessageJobPayload } from "@empulz/shared";
import {
  attachQueueErrorHandler,
  closeBullMqResources,
  createBullMqValkeyClient,
  runBullMqOp,
} from "../realtime/valkey.js";

export interface ScheduledMessageDispatcher {
  enqueue(payload: ScheduledMessageJobPayload, delayMs: number): Promise<void>;
  cancel(scheduledMessageId: string): Promise<void>;
  close?(): Promise<void>;
}

export function createBullMqScheduledMessageDispatcher(
  valkeyUrl: string,
): ScheduledMessageDispatcher {
  const connection = createBullMqValkeyClient(valkeyUrl);

  const queue = new Queue<ScheduledMessageJobPayload>(SCHEDULED_MESSAGE_QUEUE_NAME, {
    connection,
  });
  attachQueueErrorHandler(queue);

  return {
    async enqueue(payload, delayMs) {
      await runBullMqOp(connection, "scheduled-message enqueue", () =>
        queue.add("send_scheduled_message", payload, {
          jobId: payload.scheduledMessageId,
          delay: Math.max(0, Math.floor(delayMs)),
          attempts: 3,
          backoff: { type: "exponential", delay: 2000 },
          removeOnComplete: true,
          removeOnFail: 20,
        }),
      );
    },
    async cancel(scheduledMessageId) {
      await runBullMqOp(connection, "scheduled-message cancel", async () => {
        const job = await queue.getJob(scheduledMessageId);
        if (job) {
          await job.remove();
        }
      });
    },
    async close() {
      await closeBullMqResources([queue], connection);
    },
  };
}
