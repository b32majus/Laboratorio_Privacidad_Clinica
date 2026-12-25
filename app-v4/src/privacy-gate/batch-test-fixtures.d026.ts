/** Synthetic test-only bridge fixture. No production imports. */
import { beginProcessing, completeProcessing, type Job } from "../domain/job";
import { createReviewSession, type ReviewSession } from "../review/review-domain";
import { bindBatchOutputAvailability } from "./batch-authorization.d026";
export function boundBatchFixture(
  job: Job,
  sessions: Readonly<Record<number, ReviewSession>>
): Job {
  const processed = job.processing === "idle" ? completeProcessing(beginProcessing(job)) : job;
  return Object.freeze({
    ...processed,
    outputs: bindBatchOutputAvailability(processed, Object.freeze(sessions)),
  });
}
export function plainBatchFixture(job: Job) {
  const sessions: Record<number, ReviewSession> = {};
  if (job.source.type === "files")
    job.source.files.forEach((file, index) => {
      if (file.itemStatus === "completed" && file.extraction?.status === "extracted")
        sessions[index] = createReviewSession({
          originalText: file.extraction.extractedText,
          detections: [],
        });
    });
  return { job: boundBatchFixture(job, sessions), batchSessions: sessions };
}
