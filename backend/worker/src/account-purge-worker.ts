import { Queue, Worker } from "bullmq";
import type { Redis } from "ioredis";
import type { Pool } from "pg";
import { PURGE_DELETED_ACCOUNTS_QUEUE_NAME } from "@empulz/shared";
import { purgeExpiredDeletedAccounts } from "@empulz/api/integrations";
import {
  attachQueueErrorHandler,
  attachWorkerErrorHandler,
  BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS,
} from "./bullmq.js";
import type { WorkerLogger } from "./worker.js";

export interface CreateAccountPurgeWorkerOptions {
  db: Pool;
  connection: Redis;
  logger?: WorkerLogger;
  autorun?: boolean;
}

export async function registerAccountPurgeCron(connection: Redis): Promise<Queue> {
  const queue = new Queue(PURGE_DELETED_ACCOUNTS_QUEUE_NAME, { connection });
  attachQueueErrorHandler(queue, PURGE_DELETED_ACCOUNTS_QUEUE_NAME);
  await queue.upsertJobScheduler(
    "daily-account-purge",
    { pattern: "0 2 * * *" },
    { name: "purge_deleted_accounts", data: {} },
  );
  return queue;
}

export function createAccountPurgeWorker(options: CreateAccountPurgeWorkerOptions): Worker {
  const worker = new Worker(
    PURGE_DELETED_ACCOUNTS_QUEUE_NAME,
    async () => {
      return purgeExpiredDeletedAccounts(options.db);
    },
    {
      connection: options.connection,
      concurrency: 1,
      autorun: options.autorun ?? true,
      ...BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS,
    },
  );

  attachWorkerErrorHandler(worker, PURGE_DELETED_ACCOUNTS_QUEUE_NAME, options.logger);

  worker.on("failed", (job, err) => {
    options.logger?.error({ jobId: job?.id, err }, "Account purge job failed");
  });

  return worker;
}
