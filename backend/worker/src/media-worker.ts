import { Worker, type Job } from "bullmq";
import type { Redis } from "ioredis";
import {
  MEDIA_PROCESSING_QUEUE_NAME,
  mediaProcessingJobSchema,
  type MediaProcessingJobPayload,
  type ServerEnv,
} from "@empulz/shared";
import {
  createStorageService,
  EICAR_TEST_SIGNATURE,
  processMediaAttachment,
  THUMBNAIL_MAX_DIMENSION,
  THUMBNAIL_WEBP_QUALITY,
  type ProcessMediaDeps,
  type ProcessMediaOutcome,
} from "@empulz/api/integrations";
import { attachWorkerErrorHandler, BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS } from "./bullmq.js";

export {
  EICAR_TEST_SIGNATURE,
  THUMBNAIL_MAX_DIMENSION,
  THUMBNAIL_WEBP_QUALITY,
  type ProcessMediaDeps,
  type ProcessMediaOutcome,
};

export interface CreateMediaProcessingWorkerOptions extends ProcessMediaDeps {
  connection: Redis;
  config?: ServerEnv;
  valkey?: Pick<Redis, "set" | "getdel" | "eval">;
  concurrency?: number;
  autorun?: boolean;
}

export async function processMediaAttachmentJob(
  rawPayload: MediaProcessingJobPayload,
  deps: ProcessMediaDeps,
): Promise<ProcessMediaOutcome> {
  const payload = mediaProcessingJobSchema.parse(rawPayload);
  return processMediaAttachment(payload, deps);
}

/**
 * Builds the BullMQ worker that processes uploaded attachments (AV scan, EXIF strip, WebP thumbnails).
 */
export function createMediaProcessingWorker(
  options: CreateMediaProcessingWorkerOptions,
): Worker<MediaProcessingJobPayload> {
  const resolvedStorageService =
    options.storageService ??
    (options.config && options.valkey
      ? createStorageService({
          config: options.config,
          storageDir: options.storageDir,
          valkey: options.valkey,
        })
      : undefined);

  const worker = new Worker<MediaProcessingJobPayload>(
    MEDIA_PROCESSING_QUEUE_NAME,
    async (job: Job<MediaProcessingJobPayload>) => {
      return processMediaAttachmentJob(job.data, {
        db: options.db,
        storageDir: options.storageDir,
        storageService: resolvedStorageService,
        logger: options.logger,
      });
    },
    {
      connection: options.connection,
      concurrency: options.concurrency ?? 2,
      autorun: options.autorun ?? true,
      ...BULLMQ_LOW_OVERHEAD_WORKER_OPTIONS,
    },
  );

  attachWorkerErrorHandler(worker, MEDIA_PROCESSING_QUEUE_NAME, options.logger);

  worker.on("failed", (job, err) => {
    options.logger?.error?.({ jobId: job?.id, err }, "Media processing BullMQ job failed");
  });

  return worker;
}
