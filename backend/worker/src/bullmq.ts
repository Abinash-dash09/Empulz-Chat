import type { Queue, Worker } from "bullmq";
import { Redis, type RedisOptions } from "ioredis";
import { buildBullMqRedisOptions, buildRedisConnectionOptions } from "@empulz/shared";

/**
 * Conservative BullMQ worker polling/stall settings to minimize Redis command
 * consumption on free-tier providers such as Upstash.
 */
export const BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS = {
  drainDelay: 60,
  stalledInterval: 120_000,
} as const;

export function createThrottledErrorLogger(
  logFn: (err: Error, label: string) => void,
  intervalMs = 30_000,
): (err: Error, label: string) => void {
  const lastLoggedAt = new Map<string, number>();
  return (err: Error, label: string) => {
    const now = Date.now();
    const prev = lastLoggedAt.get(label) ?? 0;
    if (now - prev >= intervalMs) {
      lastLoggedAt.set(label, now);
      logFn(err, label);
    }
  };
}

export function attachWorkerErrorHandler(
  worker: Worker,
  label: string,
  logger?: { error?: (obj: unknown, msg: string) => void },
): void {
  const log = createThrottledErrorLogger((err, key) => {
    logger?.error?.({ worker: key, err }, "BullMQ worker error (will reconnect)");
  });
  worker.on("error", (err) => {
    log(err, label);
  });
}

export function attachQueueErrorHandler(
  queue: Queue,
  label: string,
  logger?: { error?: (obj: unknown, msg: string) => void },
): void {
  const log = createThrottledErrorLogger((err, key) => {
    logger?.error?.({ queue: key, err }, "BullMQ queue error (will reconnect)");
  });
  queue.on("error", (err) => {
    log(err, label);
  });
}

export function createWorkerValkeyClient(valkeyUrl: string, overrides: RedisOptions = {}): Redis {
  return new Redis(
    valkeyUrl,
    buildRedisConnectionOptions(valkeyUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: false,
      ...overrides,
    }),
  );
}

export function createBullMqConnection(valkeyUrl: string, overrides: RedisOptions = {}): Redis {
  return new Redis(valkeyUrl, buildBullMqRedisOptions(valkeyUrl, overrides));
}
