import type { SqlPool } from "../../../packages/ai-business-director-postgres/src/sql";
import type { BusinessDirectorOwnerIdentity } from "./owner-identity";

export type BootstrapResult =
  | { status: "created"; tenantId: string; ownerId: string }
  | { status: "already_initialized" };

/**
 * One-time first-tenant bootstrap. Run only with a dedicated bootstrap/migration
 * database role. It refuses to adopt or modify any pre-existing tenant.
 */
export async function bootstrapFirstBusinessDirectorTenant(
  pool: SqlPool,
  owner: BusinessDirectorOwnerIdentity,
): Promise<BootstrapResult> {
  const connection = await pool.connect();
  let open = false;
  let discard = false;

  try {
    await connection.query("BEGIN");
    open = true;
    await connection.query("SELECT pg_advisory_xact_lock(hashtext($1))", ["ai-business-director:first-tenant-bootstrap"]);

    const existing = await connection.query<{ count: string | number }>(
      "SELECT count(*)::text AS count FROM tenants",
    );
    if (Number(existing.rows[0]?.count ?? 0) > 0) {
      await connection.query("ROLLBACK");
      open = false;
      return { status: "already_initialized" };
    }

    const tenant = await connection.query<{ id: string }>(
      `INSERT INTO tenants (slug, display_name)
       VALUES ('doctorguryanova', 'Доктор Гурьянова')
       RETURNING id`,
    );
    const tenantId = tenant.rows[0]?.id;
    if (!tenantId) throw new Error("BUSINESS_DIRECTOR_TENANT_BOOTSTRAP_FAILED");

    // RLS policies are transaction-local; set the tenant before membership/profile writes.
    await connection.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);

    let ownerResult: { rows: { id: string }[] };
    try {
      // Avoid ON CONFLICT here: it requires SELECT privilege on external_subject,
      // which the narrowly scoped one-time bootstrap role intentionally lacks.
      ownerResult = await connection.query<{ id: string }>(
        `INSERT INTO owners (external_subject, display_name)
         VALUES ($1, $2)
         RETURNING id`,
        [owner.subject, owner.displayName],
      );
    } catch (error) {
      // A pre-existing owner must never be silently adopted during first-tenant setup.
      if (typeof error === "object" && error !== null && "code" in error
        && error.code === "23505") {
        throw new Error("BUSINESS_DIRECTOR_OWNER_ALREADY_EXISTS");
      }
      throw error;
    }
    const ownerId = ownerResult.rows[0]?.id;
    if (!ownerId) throw new Error("BUSINESS_DIRECTOR_OWNER_ALREADY_EXISTS");

    await connection.query(
      `INSERT INTO tenant_memberships (tenant_id, owner_id, role, status)
       VALUES ($1, $2, 'owner', 'active')`,
      [tenantId, ownerId],
    );
    await connection.query(
      `INSERT INTO business_profiles
        (tenant_id, industry, business_model, profile, goals, constraints, currency, timezone)
       VALUES ($1, 'healthcare', 'online_informational_consultations',
         '{"business":"online informational consultation services","pilot_mode":"read_only"}'::jsonb,
         '[]'::jsonb,
         '["no_patient_data","no_medical_content_generation","no_booking_or_payment_actions","no_ad_spend","no_publication","no_website_mutations"]'::jsonb,
         'RUB', 'Europe/Moscow')`,
      [tenantId],
    );

    await connection.query("COMMIT");
    open = false;
    return { status: "created", tenantId, ownerId };
  } catch (error) {
    if (open) {
      try {
        await connection.query("ROLLBACK");
      } catch {
        discard = true;
      }
    }
    throw error;
  } finally {
    connection.release(discard);
  }
}
