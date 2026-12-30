#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGRATIONS_DIR="$ROOT_DIR/packages/ai-business-director-core/migrations"
: "${AI_BD_MIGRATION_DATABASE_URL:?AI_BD_MIGRATION_DATABASE_URL is required; generic site DATABASE_URL fallback is forbidden}"

if ! command -v psql >/dev/null 2>&1; then
  echo "psql is required to apply Business Director migrations." >&2
  exit 1
fi

if command -v sha256sum >/dev/null 2>&1; then
  checksum_file() { sha256sum "$1" | awk '{print $1}'; }
elif command -v shasum >/dev/null 2>&1; then
  checksum_file() { shasum -a 256 "$1" | awk '{print $1}'; }
else
  echo "sha256sum or shasum is required." >&2
  exit 1
fi

migrations=(
  001_initial_tenant_schema.sql
  002_budget_ledger_and_audit_guards.sql
  003_policy_budget_binding.sql
  004_financial_currency_and_idempotency_constraints.sql
  005_tenant_execution_control.sql
  006_budget_policy_attribution.sql
  007_integration_lifecycle.sql
  008_opportunities_and_forecast_evidence.sql
  009_business_cycle_history.sql
  010_durable_jobs.sql
  011_memory_retention_guards.sql
  012_membership_self_lookup.sql
  013_owner_self_lookup.sql
  014_tenant_self_lookup.sql
  015_integration_credential_envelopes.sql
  016_gigachat_integration_registration.sql
  017_owner_membership_lock.sql
  018_oauth_client_credentials_purpose.sql
  019_remove_unused_integration_lifecycle_table.sql
  020_owner_budget_controls.sql
  021_credential_writer_runtime_access.sql
)

sql_file="$(mktemp)"
trap 'rm -f "$sql_file"' EXIT

cat > "$sql_file" <<'SQL'
\set ON_ERROR_STOP on
DO $migration_role$
DECLARE
  is_superuser boolean;
  can_bypass_rls boolean;
  can_create_roles boolean;
BEGIN
  SELECT rolsuper, rolbypassrls, rolcreaterole
  INTO is_superuser, can_bypass_rls, can_create_roles
  FROM pg_roles
  WHERE rolname = current_user;

  IF is_superuser OR NOT can_bypass_rls OR can_create_roles THEN
    RAISE EXCEPTION 'Migration role must be non-superuser, BYPASSRLS, and must not have CREATEROLE';
  END IF;
END
$migration_role$;

SET search_path TO ai_business_director, pg_catalog;

SELECT pg_advisory_lock(hashtextextended('ai-business-director:migrations', 0));

CREATE TABLE IF NOT EXISTS ai_business_director.ai_business_director_schema_migrations (
  migration_id text PRIMARY KEY,
  checksum char(64) NOT NULL,
  applied_at timestamptz NOT NULL DEFAULT now()
);
SQL

for migration in "${migrations[@]}"; do
  migration_path="$MIGRATIONS_DIR/$migration"
  if [[ ! -f "$migration_path" ]]; then
    echo "Missing migration: $migration_path" >&2
    exit 1
  fi
  checksum="$(checksum_file "$migration_path")"

  cat >> "$sql_file" <<SQL
SELECT EXISTS (
  SELECT 1 FROM ai_business_director.ai_business_director_schema_migrations
  WHERE migration_id = '$migration'
) AS already_applied \\gset

\\if :already_applied
  SELECT checksum = '$checksum' AS checksum_matches
  FROM ai_business_director.ai_business_director_schema_migrations
  WHERE migration_id = '$migration' \\gset
  \\if :checksum_matches
    \\echo "Skipping already applied migration: $migration"
  \\else
    \\echo "ERROR: checksum changed for applied migration: $migration"
    \\quit 1
  \\endif
\\else
  \\echo "Applying migration: $migration"
  BEGIN;
  \\i $migration_path
  INSERT INTO ai_business_director.ai_business_director_schema_migrations (migration_id, checksum)
  VALUES ('$migration', '$checksum');
  COMMIT;
\\endif
SQL
done

cat >> "$sql_file" <<'SQL'
SELECT pg_advisory_unlock(hashtextextended('ai-business-director:migrations', 0));
SELECT migration_id, checksum, applied_at
FROM ai_business_director.ai_business_director_schema_migrations
ORDER BY migration_id;
SQL

psql "$AI_BD_MIGRATION_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f "$sql_file"
