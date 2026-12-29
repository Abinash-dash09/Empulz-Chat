import { Queue, type JobsOptions } from "bullmq";
import {
  attachQueueErrorHandler,
  closeBullMqResources,
  createBullMqValkeyClient,
  runBullMqOp,
} from "../realtime/valkey.js";
import {
  GDRIVE_UNFURL_QUEUE_NAME,
  GENERIC_UNFURL_QUEUE_NAME,
  GITHUB_UNFURL_QUEUE_NAME,
  type GDriveUnfurlJobPayload,
  type GenericUnfurlJobPayload,
  type GitHubUnfurlJobPayload,
} from "@empulz/shared";

export const DEFAULT_UNFURL_JOB_OPTIONS: JobsOptions = {
  attempts: 2,
  backoff: {
    type: "exponential",
    delay: 1_000,
  },
  removeOnComplete: true,
  removeOnFail: 100,
};

export interface UnfurlDispatcher {
  enqueue(payload: GitHubUnfurlJobPayload): Promise<void>;
  enqueueGDrive?: (payload: GDriveUnfurlJobPayload) => Promise<void>;
  enqueueGeneric?: (payload: GenericUnfurlJobPayload) => Promise<void>;
  close?: () => Promise<void>;
}

/**
 * Creates BullMQ Queues and dispatchers for GitHub & Google Drive link unfurls backed by Valkey.
 */
export function createBullMqUnfurlDispatcher(valkeyUrl: string): UnfurlDispatcher {
  const connection = createBullMqValkeyClient(valkeyUrl);

  const githubQueue = new Queue<GitHubUnfurlJobPayload>(GITHUB_UNFURL_QUEUE_NAME, {
    connection,
    defaultJobOptions: DEFAULT_UNFURL_JOB_OPTIONS,
  });
  attachQueueErrorHandler(githubQueue);

  const gdriveQueue = new Queue<GDriveUnfurlJobPayload>(GDRIVE_UNFURL_QUEUE_NAME, {
    connection,
    defaultJobOptions: DEFAULT_UNFURL_JOB_OPTIONS,
  });
  attachQueueErrorHandler(gdriveQueue);

  const genericQueue = new Queue<GenericUnfurlJobPayload>(GENERIC_UNFURL_QUEUE_NAME, {
    connection,
    defaultJobOptions: DEFAULT_UNFURL_JOB_OPTIONS,
  });
  attachQueueErrorHandler(genericQueue);

  return {
    async enqueue(payload: GitHubUnfurlJobPayload): Promise<void> {
      await runBullMqOp(connection, "github-unfurl enqueue", () =>
        githubQueue.add(GITHUB_UNFURL_QUEUE_NAME, payload, {
          jobId: `unfurl-${payload.messageId}`,
        }),
      );
    },
    async enqueueGDrive(payload: GDriveUnfurlJobPayload): Promise<void> {
      await runBullMqOp(connection, "gdrive-unfurl enqueue", () =>
        gdriveQueue.add(GDRIVE_UNFURL_QUEUE_NAME, payload, {
          jobId: `gdrive-unfurl-${payload.messageId}`,
        }),
      );
    },
    async enqueueGeneric(payload: GenericUnfurlJobPayload): Promise<void> {
      await runBullMqOp(connection, "generic-unfurl enqueue", () =>
        genericQueue.add(GENERIC_UNFURL_QUEUE_NAME, payload, {
          jobId: `generic-unfurl-${payload.messageId}`,
        }),
      );
    },
    async close(): Promise<void> {
      await closeBullMqResources([githubQueue, gdriveQueue, genericQueue], connection);
    },
  };
}
