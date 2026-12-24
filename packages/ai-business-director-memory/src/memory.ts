import type { SqlConnection } from "../../ai-business-director-postgres/src/sql";

export type BusinessMemoryType = "business" | "decision" | "execution" | "forecast" | "strategy" | "owner_preference";
export interface BusinessMemoryRecord {
  id: string; tenantId: string; type: BusinessMemoryType; content: Record<string, unknown>;
  sourceReference?: string; confidence?: number; observedAt: string; expiresAt?: string;
}
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const memoryTypes = new Set<BusinessMemoryType>(["business","decision","execution","forecast","strategy","owner_preference"]);
const sensitiveKey = /(password|secret|token|api[_-]?key|authorization|cookie|patient|medical_record|symptom|diagnosis)/i;
function safeContent(value: unknown, depth = 0): boolean {
  if (depth > 8) return false;
  if (Array.isArray(value)) return value.length <= 100 && value.every((item) => safeContent(item, depth + 1));
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    return entries.length <= 100 && entries.every(([key, item]) =>
      !sensitiveKey.test(key) && safeContent(item, depth + 1));
  }
  if (typeof value === "string") return value.length <= 8000 && !/\bBearer\s+[A-Za-z0-9._~-]+/i.test(value);
  return value === null || (typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean";
}
function validIso(value: string): boolean {
  return Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}

/** Connection must already be bound to the same tenant by PostgresTenantUnitOfWork. */
export class PostgresTenantMemoryStore {
  constructor(private readonly db: SqlConnection, private readonly tenantId: string) {
    if (!uuidV4.test(tenantId)) throw new Error("invalid_tenant_id");
  }

  async remember(record: BusinessMemoryRecord): Promise<void> {
    if (record.tenantId !== this.tenantId) throw new Error("tenant_mismatch");
    if (!uuidV4.test(record.id) || !memoryTypes.has(record.type)) throw new Error("invalid_memory_identity");
    if (!validIso(record.observedAt) || (record.expiresAt !== undefined &&
        (!validIso(record.expiresAt) || Date.parse(record.expiresAt) <= Date.parse(record.observedAt)))) {
      throw new Error("invalid_memory_retention");
    }
    if (record.confidence !== undefined &&
        (!Number.isFinite(record.confidence) || record.confidence < 0 || record.confidence > 1)) {
      throw new Error("invalid_memory_confidence");
    }
    if (record.sourceReference !== undefined && record.sourceReference.length > 500) throw new Error("invalid_memory_source");
    if (!record.content || typeof record.content !== "object" || Array.isArray(record.content) || !safeContent(record.content)) {
      throw new Error("unsafe_memory_content");
    }
    const content = JSON.stringify(record.content);
    if (new TextEncoder().encode(content).byteLength > 65536) throw new Error("memory_content_too_large");
    await this.db.query(
      `INSERT INTO memory_records
       (id,tenant_id,memory_type,content,source_reference,confidence,observed_at,expires_at)
       VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7::timestamptz,$8::timestamptz)`,
      [record.id,this.tenantId,record.type,content,record.sourceReference ?? null,
       record.confidence ?? null,record.observedAt,record.expiresAt ?? null],
    );
  }

  async recall(type: BusinessMemoryType, limit = 50, now = new Date().toISOString()): Promise<BusinessMemoryRecord[]> {
    if (!memoryTypes.has(type) || !Number.isInteger(limit) || limit < 1 || limit > 100 || !validIso(now)) {
      throw new Error("invalid_memory_query");
    }
    const result = await this.db.query<Record<string, unknown>>(
      `SELECT id,tenant_id,memory_type,content,source_reference,confidence,observed_at,expires_at
       FROM memory_records WHERE tenant_id=$1 AND memory_type=$2
         AND (expires_at IS NULL OR expires_at>$3::timestamptz)
       ORDER BY observed_at DESC,id DESC LIMIT $4`,
      [this.tenantId,type,now,limit],
    );
    return result.rows.map((row) => ({
      id: String(row.id), tenantId: String(row.tenant_id), type: String(row.memory_type) as BusinessMemoryType,
      content: typeof row.content === "string" ? JSON.parse(row.content) as Record<string, unknown> : row.content as Record<string, unknown>,
      ...(row.source_reference ? { sourceReference: String(row.source_reference) } : {}),
      ...(row.confidence !== null && row.confidence !== undefined ? { confidence: Number(row.confidence) } : {}),
      observedAt: new Date(String(row.observed_at)).toISOString(),
      ...(row.expires_at ? { expiresAt: new Date(String(row.expires_at)).toISOString() } : {}),
    }));
  }

  async pruneExpired(now: string, limit = 100): Promise<number> {
    if (!validIso(now) || !Number.isInteger(limit) || limit < 1 || limit > 1000) throw new Error("invalid_memory_retention");
    const result = await this.db.query(
      `WITH expired AS (
        SELECT id FROM memory_records WHERE tenant_id=$1 AND expires_at IS NOT NULL
          AND expires_at<=$2::timestamptz ORDER BY expires_at,id FOR UPDATE SKIP LOCKED LIMIT $3
       )
       DELETE FROM memory_records m USING expired e
       WHERE m.tenant_id=$1 AND m.id=e.id`,
      [this.tenantId,now,limit],
    );
    return result.rowCount ?? 0;
  }
}
