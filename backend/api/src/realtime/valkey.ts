import { Redis, type RedisOptions } from "ioredis";
import { buildBullMqRedisOptions, buildRedisConnectionOptions } from "@empulz/shared";

export const VALKEY_OPERATION_TIMEOUT_MS = 2_000;
export const VALKEY_COMMAND_TIMEOUT_MS = 800;

export function createValkeyClient(valkeyUrl: string, overrides: RedisOptions = {}): Redis {
  return new Redis(
    valkeyUrl,
    buildRedisConnectionOptions(valkeyUrl, {
      maxRetriesPerRequest: 3,
      enableReadyCheck: true,
      lazyConnect: false,
      commandTimeout: VALKEY_COMMAND_TIMEOUT_MS,
      ...overrides,
    }),
  );
}

export function createBullMqValkeyClient(valkeyUrl: string, overrides: RedisOptions = {}): Redis {
  const client = new Redis(valkeyUrl, buildBullMqRedisOptions(valkeyUrl, overrides));
  client.on("error", () => {
    // Prevent unhandled 'error' event crashes during Redis outages; callers enforce 2s timeouts.
  });
  return client;
}

export function attachQueueErrorHandler(queue: {
  on: (event: "error", listener: (err: Error) => void) => unknown;
}): void {
  queue.on("error", () => {
    // Prevent unhandled 'error' event crashes during Redis outages.
  });
}

export async function withValkeyTimeout<T>(
  promise: Promise<T>,
  label: string,
  timeoutMs = VALKEY_OPERATION_TIMEOUT_MS,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export async function runBullMqOp<T>(
  connection: Redis,
  label: string,
  op: () => Promise<T>,
  timeoutMs = VALKEY_OPERATION_TIMEOUT_MS,
): Promise<T> {
  if (
    connection.status === "reconnecting" ||
    connection.status === "close" ||
    connection.status === "end"
  ) {
    throw new Error(`${label} skipped: Valkey unavailable (status=${connection.status})`);
  }
  return withValkeyTimeout(op(), label, timeoutMs);
}

export async function closeBullMqResources(
  queues: Array<{ close: () => Promise<void> }>,
  connection: Redis,
): Promise<void> {
  await Promise.all(
    queues.map((q) => withValkeyTimeout(q.close(), "queue close", 500).catch(() => {})),
  );
  if (connection.status === "ready") {
    await withValkeyTimeout(connection.quit(), "redis quit", 500).catch(() => {
      connection.disconnect();
    });
  } else {
    connection.disconnect();
  }
}
