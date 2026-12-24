import type { SqlConnection } from "../../ai-business-director-postgres/src/sql";

export type DurableJobStatus = "pending" | "running" | "retry_wait" | "succeeded" | "dead_letter" | "cancelled";
export interface DurableJob {
  id: string; tenantId: string; type: string; payload: Record<string, unknown>;
  dedupeKey: string; status: DurableJobStatus; attempts: number; maxAttempts: number;
  runAfter: string; leaseOwner?: string; leaseUntil?: string; lastErrorCode?: string;
}
export interface EnqueueJob {
  id: string; tenantId: string; type: string; payload: Record<string, unknown>;
  dedupeKey: string; runAfter: string; maxAttempts?: number;
}
const safeCode = /^[a-z][a-z0-9_.-]{0,79}$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const iso = (value: string) => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

/** Must be constructed with a connection already inside PostgresTenantUnitOfWork. */
export class PostgresTenantJobQueue {
  constructor(private readonly db: SqlConnection, private readonly tenantId: string) {
    if (!uuid.test(tenantId)) throw new Error("invalid_tenant_id");
  }

  async enqueue(input: EnqueueJob): Promise<{ job: DurableJob; inserted: boolean }> {
    if (input.tenantId !== this.tenantId) throw new Error("tenant_mismatch");
    if (!uuid.test(input.id) || !/^[a-z][a-z0-9_.-]{1,79}$/.test(input.type)) throw new Error("invalid_job_identity");
    if (!input.dedupeKey.trim() || input.dedupeKey.length > 200 || !iso(input.runAfter)) throw new Error("invalid_job_schedule");
    const max = input.maxAttempts ?? 5;
    if (!Number.isInteger(max) || max < 1 || max > 20) throw new Error("invalid_max_attempts");
    const payload = JSON.stringify(input.payload);
    if (payload.length > 262144) throw new Error("job_payload_too_large");
    const inserted = await this.db.query<{ id: string }>(
      `INSERT INTO ai_business_director_jobs
       (tenant_id,id,job_type,payload,dedupe_key,run_after,max_attempts)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7)
       ON CONFLICT (tenant_id,dedupe_key) DO NOTHING RETURNING id`,
      [this.tenantId,input.id,input.type,payload,input.dedupeKey,input.runAfter,max],
    );
    const row = await this.db.query<Record<string, unknown>>(
      `SELECT id,tenant_id,job_type,payload,dedupe_key,status,attempts,max_attempts,
       run_after,lease_owner,lease_until,last_error_code
       FROM ai_business_director_jobs WHERE tenant_id=$1 AND dedupe_key=$2`,
      [this.tenantId,input.dedupeKey],
    );
    if (!row.rows[0]) throw new Error("job_enqueue_readback_failed");
    const job = this.map(row.rows[0]);
    if (job.id !== input.id && inserted.rows.length) throw new Error("job_idempotency_invariant");
    return { job, inserted: inserted.rows.length === 1 };
  }

  async claim(workerId: string, leaseSeconds = 60): Promise<DurableJob | null> {
    if (!/^[a-zA-Z0-9_.:-]{1,100}$/.test(workerId) || !Number.isInteger(leaseSeconds) || leaseSeconds < 10 || leaseSeconds > 900) {
      throw new Error("invalid_job_lease");
    }
    const result = await this.db.query<Record<string, unknown>>(
      `WITH expired AS (
        UPDATE ai_business_director_jobs
        SET status=CASE WHEN attempts>=max_attempts THEN 'dead_letter' ELSE 'retry_wait' END,
            run_after=now(), lease_owner=NULL, lease_until=NULL,
            completed_at=CASE WHEN attempts>=max_attempts THEN now() ELSE NULL END,
            last_error_code='lease_expired', updated_at=now()
        WHERE tenant_id=$1 AND status='running' AND lease_until<now()
        RETURNING id
      ), candidate AS (
        SELECT tenant_id,id FROM ai_business_director_jobs
        WHERE tenant_id=$1 AND status IN ('pending','retry_wait')
          AND run_after<=now() AND attempts<max_attempts
        ORDER BY run_after,created_at,id
        FOR UPDATE SKIP LOCKED LIMIT 1
      )
      UPDATE ai_business_director_jobs j SET status='running', attempts=j.attempts+1,
        lease_owner=$2, lease_until=now()+($3::text || ' seconds')::interval,
        updated_at=now(), completed_at=NULL
      FROM candidate c WHERE j.tenant_id=c.tenant_id AND j.id=c.id
      RETURNING j.id,j.tenant_id,j.job_type,j.payload,j.dedupe_key,j.status,j.attempts,
        j.max_attempts,j.run_after,j.lease_owner,j.lease_until,j.last_error_code`,
      [this.tenantId,workerId,leaseSeconds],
    );
    return result.rows[0] ? this.map(result.rows[0]) : null;
  }

  async extend(jobId: string, workerId: string, leaseSeconds = 60): Promise<boolean> {
    if (!uuid.test(jobId) || !workerId || leaseSeconds < 10 || leaseSeconds > 900) throw new Error("invalid_job_lease");
    const r = await this.db.query(
      `UPDATE ai_business_director_jobs SET lease_until=now()+($4::text || ' seconds')::interval,updated_at=now()
       WHERE tenant_id=$1 AND id=$2 AND status='running' AND lease_owner=$3 AND lease_until>now()`,
      [this.tenantId,jobId,workerId,leaseSeconds],
    );
    return r.rowCount === 1;
  }

  async complete(jobId: string, workerId: string): Promise<boolean> {
    const r = await this.db.query(
      `UPDATE ai_business_director_jobs SET status='succeeded',lease_owner=NULL,lease_until=NULL,
       completed_at=now(),updated_at=now() WHERE tenant_id=$1 AND id=$2 AND status='running'
       AND lease_owner=$3 AND lease_until>now()`,
      [this.tenantId,jobId,workerId],
    );
    return r.rowCount === 1;
  }

  async fail(jobId: string, workerId: string, code: string, retryBaseSeconds = 30): Promise<"retry_wait" | "dead_letter" | "lease_lost"> {
    if (!uuid.test(jobId) || !safeCode.test(code) || !Number.isInteger(retryBaseSeconds) || retryBaseSeconds < 1 || retryBaseSeconds > 3600) {
      throw new Error("invalid_job_failure");
    }
    const r = await this.db.query<{ status: "retry_wait" | "dead_letter" }>(
      `UPDATE ai_business_director_jobs SET
       status=CASE WHEN attempts>=max_attempts THEN 'dead_letter' ELSE 'retry_wait' END,
       run_after=CASE WHEN attempts>=max_attempts THEN run_after ELSE
         now()+LEAST(3600, $4::integer * power(2, GREATEST(0,attempts-1))) * interval '1 second' END,
       lease_owner=NULL,lease_until=NULL,last_error_code=$5,updated_at=now(),
       completed_at=CASE WHEN attempts>=max_attempts THEN now() ELSE NULL END
       WHERE tenant_id=$1 AND id=$2 AND status='running' AND lease_owner=$3 AND lease_until>now()
       RETURNING status`,
      [this.tenantId,jobId,workerId,retryBaseSeconds,code],
    );
    return r.rows[0]?.status ?? "lease_lost";
  }

  private map(row: Record<string, unknown>): DurableJob {
    return {
      id: String(row.id), tenantId: String(row.tenant_id), type: String(row.job_type),
      payload: row.payload as Record<string, unknown>, dedupeKey: String(row.dedupe_key),
      status: String(row.status) as DurableJobStatus, attempts: Number(row.attempts),
      maxAttempts: Number(row.max_attempts), runAfter: new Date(String(row.run_after)).toISOString(),
      ...(row.lease_owner ? { leaseOwner: String(row.lease_owner) } : {}),
      ...(row.lease_until ? { leaseUntil: new Date(String(row.lease_until)).toISOString() } : {}),
      ...(row.last_error_code ? { lastErrorCode: String(row.last_error_code) } : {}),
    };
  }
}
