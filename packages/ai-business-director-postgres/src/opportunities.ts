import type { OpportunityRecord, TenantContext } from "../../ai-business-director-core/src/ports";
import type { SqlConnection } from "./sql";
import { validateOpportunity, type BusinessOpportunity, type OpportunityStatus } from "../../ai-business-director-opportunities/src/opportunity-engine";

type Row = Record<string, unknown>;

function stringValue(value: unknown, field: string): string {
  if (typeof value !== "string") throw new Error(`Database returned invalid ${field}.`);
  return value;
}
function jsonValue<T>(value: unknown, field: string): T {
  if (typeof value === "string") return JSON.parse(value) as T;
  if (value === null || value === undefined) throw new Error(`Database returned missing ${field}.`);
  return value as T;
}
function iso(value: unknown, field: string): string {
  const date = value instanceof Date ? value : new Date(String(value));
  if (!Number.isFinite(date.getTime())) throw new Error(`Database returned invalid ${field}.`);
  return date.toISOString();
}
function mapOpportunity(row: Row, tenantId: string): BusinessOpportunity {
  const opportunity: BusinessOpportunity = {
    id: stringValue(row.id, "opportunity ID"),
    tenantId: stringValue(row.tenant_id, "opportunity tenant") as BusinessOpportunity["tenantId"],
    category: stringValue(row.category, "opportunity category") as BusinessOpportunity["category"],
    title: stringValue(row.title, "opportunity title"),
    description: stringValue(row.description, "opportunity description"),
    detectedAt: iso(row.detected_at, "opportunity detected_at"),
    ...(row.review_by ? { reviewBy: iso(row.review_by, "opportunity review_by") } : {}),
    status: stringValue(row.status, "opportunity status") as OpportunityStatus,
    assessment: jsonValue<BusinessOpportunity["assessment"]>(row.assessment, "opportunity assessment"),
    affectedMetricKeys: jsonValue<string[]>(row.affected_metric_keys, "affected metric keys"),
    evidence: jsonValue<BusinessOpportunity["evidence"]>(row.evidence, "opportunity evidence"),
    assumptions: jsonValue<string[]>(row.assumptions, "opportunity assumptions"),
    risks: jsonValue<string[]>(row.risks, "opportunity risks"),
    suggestedNextStep: stringValue(row.suggested_next_step, "opportunity next step"),
  };
  return validateOpportunity(opportunity, tenantId as BusinessOpportunity["tenantId"]);
}

const transitions: Record<OpportunityStatus, OpportunityStatus[]> = {
  observed: ["validated", "dismissed", "resolved", "expired"],
  validated: ["proposed", "dismissed", "resolved", "expired"],
  proposed: ["dismissed", "resolved", "expired"],
  dismissed: [],
  resolved: [],
  expired: [],
};

/** Tenant-bound durable opportunity repository; use only inside TenantUnitOfWork. */
export class PostgresOpportunityRepository {
  constructor(private readonly connection: SqlConnection) {}

  async create(context: TenantContext, raw: OpportunityRecord): Promise<void> {
    const item = validateOpportunity(raw as BusinessOpportunity, context.tenantId);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(item.id)) {
      throw new Error("Persisted opportunity IDs must be UUIDs.");
    }
    await this.connection.query(
      `INSERT INTO business_opportunities
       (tenant_id, id, category, title, description, detected_at, review_by, status,
        assessment, affected_metric_keys, evidence, assumptions, risks, suggested_next_step)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14)`,
      [
        context.tenantId, item.id, item.category, item.title, item.description,
        item.detectedAt, item.reviewBy ?? null, item.status,
        JSON.stringify(item.assessment), JSON.stringify(item.affectedMetricKeys),
        JSON.stringify(item.evidence), JSON.stringify(item.assumptions),
        JSON.stringify(item.risks), item.suggestedNextStep,
      ],
    );
  }

  async get(context: TenantContext, id: string): Promise<BusinessOpportunity | null> {
    const result = await this.connection.query<Row>(
      "SELECT * FROM business_opportunities WHERE tenant_id = $1 AND id = $2 LIMIT 1",
      [context.tenantId, id],
    );
    return result.rows[0] ? mapOpportunity(result.rows[0], context.tenantId) : null;
  }

  async list(context: TenantContext, statuses?: string[], limit = 100): Promise<BusinessOpportunity[]> {
    if (!Number.isInteger(limit) || limit < 1 || limit > 500) throw new Error("Opportunity page size must be between 1 and 500.");
    const result = await this.connection.query<Row>(
      `SELECT * FROM business_opportunities
       WHERE tenant_id = $1 AND ($2::text[] IS NULL OR status = ANY($2::text[]))
       ORDER BY detected_at DESC, id DESC LIMIT $3`,
      [context.tenantId, statuses?.length ? statuses : null, limit],
    );
    return result.rows.map(row => mapOpportunity(row, context.tenantId));
  }

  async transition(
    context: TenantContext,
    id: string,
    expected: string[],
    next: string,
  ): Promise<boolean> {
    if (expected.length === 0 || expected.some(status => !transitions[status as OpportunityStatus]?.includes(next as OpportunityStatus))) {
      throw new Error("Illegal opportunity lifecycle transition.");
    }
    const result = await this.connection.query(
      `UPDATE business_opportunities
       SET status = $4, version = version + 1, updated_at = $5
       WHERE tenant_id = $1 AND id = $2 AND status = ANY($3::text[])`,
      [context.tenantId, id, expected, next, context.now],
    );
    return result.rowCount === 1;
  }
}
