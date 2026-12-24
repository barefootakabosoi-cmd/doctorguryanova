import type { TenantContext, BusinessCycleRunRecord, BusinessCycleRunEvent, BusinessCycleRunRepository } from "../../ai-business-director-core/src/ports";
import type { SqlConnection } from "./sql";

type Row = Record<string, unknown>;
function textValue(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`Database returned invalid ${field}.`);
  return value;
}
function timestamp(value: unknown, field: string): string {
  const parsed = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(parsed.getTime())) throw new Error(`Database returned invalid ${field}.`);
  return parsed.toISOString();
}
function json<T>(value: unknown): T {
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}
function mapRun(row: Row): BusinessCycleRunRecord {
  return {
    id: textValue(row.id, "cycle run ID"),
    tenantId: textValue(row.tenant_id, "cycle run tenant") as BusinessCycleRunRecord["tenantId"],
    state: textValue(row.state, "cycle run state") as BusinessCycleRunRecord["state"],
    generatedAt: timestamp(row.generated_at, "cycle generated_at"),
    completedAt: timestamp(row.completed_at, "cycle completed_at"),
    ...(row.proposal_id ? { proposalId: String(row.proposal_id) } : {}),
    ...(row.selected_candidate_id ? { selectedCandidateId: String(row.selected_candidate_id) } : {}),
    report: json<Record<string, unknown>>(row.report),
  };
}
function mapEvent(row: Row): BusinessCycleRunEvent {
  return {
    id: textValue(row.id, "cycle event ID"),
    tenantId: textValue(row.tenant_id, "cycle event tenant") as BusinessCycleRunEvent["tenantId"],
    runId: textValue(row.run_id, "cycle event run ID"),
    sequence: Number(row.sequence),
    event: textValue(row.event, "cycle event type"),
    entityId: textValue(row.entity_id, "cycle event entity ID"),
    summary: textValue(row.safe_summary, "cycle event summary"),
    occurredAt: timestamp(row.occurred_at, "cycle event occurred_at"),
  };
}

/** Transaction-bound, tenant-scoped immutable cycle history adapter. */
export class PostgresBusinessCycleRunRepository implements BusinessCycleRunRepository {
  constructor(private readonly connection: SqlConnection) {}

  async create(ctx: TenantContext, run: BusinessCycleRunRecord): Promise<void> {
    if (run.tenantId !== ctx.tenantId) throw new Error("Cross-tenant cycle run rejected.");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(run.id)) throw new Error("Cycle run ID must be UUIDv4.");
    if (run.proposalId && !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(run.proposalId)) throw new Error("Cycle proposal ID must be a UUID.");
    if (Date.parse(run.completedAt) < Date.parse(run.generatedAt)) throw new Error("Cycle completion cannot precede generation.");
    const serialized = JSON.stringify(run.report);
    if (!serialized || new TextEncoder().encode(serialized).length > 1_048_576) throw new Error("Cycle report exceeds the 1 MiB persistence limit.");
    await this.connection.query(
      `INSERT INTO business_cycle_runs
        (tenant_id,id,state,generated_at,completed_at,proposal_id,selected_candidate_id,report)
       VALUES ($1,$2,$3,$4::timestamptz,$5::timestamptz,$6,$7,$8::jsonb)`,
      [ctx.tenantId,run.id,run.state,run.generatedAt,run.completedAt,run.proposalId ?? null,run.selectedCandidateId ?? null,serialized],
    );
  }

  async get(ctx: TenantContext, runId: string): Promise<BusinessCycleRunRecord | null> {
    const result = await this.connection.query<Row>(
      "SELECT tenant_id,id,state,generated_at,completed_at,proposal_id,selected_candidate_id,report FROM business_cycle_runs WHERE tenant_id=$1 AND id=$2 LIMIT 1",
      [ctx.tenantId,runId],
    );
    return result.rows[0] ? mapRun(result.rows[0]) : null;
  }

  async list(ctx: TenantContext, limit = 20): Promise<BusinessCycleRunRecord[]> {
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) throw new Error("Cycle history limit must be between 1 and 100.");
    const result = await this.connection.query<Row>(
      "SELECT tenant_id,id,state,generated_at,completed_at,proposal_id,selected_candidate_id,report FROM business_cycle_runs WHERE tenant_id=$1 ORDER BY generated_at DESC,id DESC LIMIT $2",
      [ctx.tenantId,limit],
    );
    return result.rows.map(mapRun);
  }

  async appendEvent(ctx: TenantContext, event: BusinessCycleRunEvent): Promise<void> {
    if (event.tenantId !== ctx.tenantId) throw new Error("Cross-tenant cycle event rejected.");
    if (!Number.isSafeInteger(event.sequence) || event.sequence < 1) throw new Error("Cycle event sequence must be a positive integer.");
    if (!event.event.trim() || !event.summary.trim() || event.summary.length > 500) throw new Error("Cycle event must contain a safe summary of at most 500 characters.");
    await this.connection.query(
      `INSERT INTO business_cycle_run_events
        (tenant_id,run_id,id,sequence,event,entity_id,safe_summary,occurred_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz)`,
      [ctx.tenantId,event.runId,event.id,event.sequence,event.event,event.entityId,event.summary,event.occurredAt],
    );
  }

  async listEvents(ctx: TenantContext, runId: string): Promise<BusinessCycleRunEvent[]> {
    const result = await this.connection.query<Row>(
      "SELECT tenant_id,run_id,id,sequence,event,entity_id,safe_summary,occurred_at FROM business_cycle_run_events WHERE tenant_id=$1 AND run_id=$2 ORDER BY sequence ASC",
      [ctx.tenantId,runId],
    );
    return result.rows.map(mapEvent);
  }
}
