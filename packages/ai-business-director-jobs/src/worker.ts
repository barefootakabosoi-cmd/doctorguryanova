import type { DurableJob, PostgresTenantJobQueue } from "./jobs";

export interface JobHandler {
  readonly type: string;
  handle(job: DurableJob, signal: AbortSignal): Promise<void>;
}
export interface WorkerResult {
  outcome: "idle" | "succeeded" | "retry_wait" | "dead_letter" | "lease_lost" | "unknown_handler";
  jobId?: string;
}

/** One bounded job per invocation; intended for authenticated cron/queue triggers. */
export async function runOneTenantJob(
  queue: PostgresTenantJobQueue,
  workerId: string,
  handlers: readonly JobHandler[],
  leaseSeconds = 120,
): Promise<WorkerResult> {
  const job = await queue.claim(workerId, leaseSeconds);
  if (!job) return { outcome: "idle" };
  const handler = handlers.find((item) => item.type === job.type);
  if (!handler) {
    const outcome = await queue.fail(job.id, workerId, "handler_unavailable");
    return { outcome, jobId: job.id };
  }
  const controller = new AbortController();
  let heartbeatBusy = false;
  const heartbeat = setInterval(async () => {
    if (heartbeatBusy || controller.signal.aborted) return;
    heartbeatBusy = true;
    try {
      if (!(await queue.extend(job.id, workerId, leaseSeconds))) controller.abort();
    } catch {
      controller.abort();
    } finally {
      heartbeatBusy = false;
    }
  }, Math.max(5000, Math.floor(leaseSeconds * 500)));
  try {
    await handler.handle(job, controller.signal);
    if (controller.signal.aborted) {
      const outcome = await queue.fail(job.id, workerId, "lease_lost_or_cancelled");
      return { outcome, jobId: job.id };
    }
    const completed = await queue.complete(job.id, workerId);
    return { outcome: completed ? "succeeded" : "lease_lost", jobId: job.id };
  } catch {
    const outcome = await queue.fail(job.id, workerId, "handler_failed");
    return { outcome, jobId: job.id };
  } finally {
    clearInterval(heartbeat);
  }
}
