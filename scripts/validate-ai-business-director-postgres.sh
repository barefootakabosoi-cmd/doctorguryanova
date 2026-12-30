#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# CI provisions the same non-superuser/BYPASSRLS migration role required by
# the production runner, then applies the complete sequence twice to prove
# checksum validation and idempotent skipping.
psql -v ON_ERROR_STOP=1 -f "$ROOT_DIR/scripts/provision-ai-business-director-migrator-role.sql"
psql -v ON_ERROR_STOP=1 -c "ALTER ROLE ai_bd_migrator PASSWORD 'ci-migrator-password'"

export AI_BD_MIGRATION_DATABASE_URL="postgres://ai_bd_migrator:ci-migrator-password@${PGHOST:-localhost}:${PGPORT:-5432}/${PGDATABASE:-ai_business_director_test}"
bash "$ROOT_DIR/scripts/apply-ai-business-director-migrations.sh"
bash "$ROOT_DIR/scripts/apply-ai-business-director-migrations.sh"

# Exercise the exact least-privilege role scripts intended for the operator.
psql -v ON_ERROR_STOP=1 -c "CREATE TABLE IF NOT EXISTS public.ai_bd_site_canary (secret text NOT NULL)"
# PUBLIC grants cannot be cancelled by a role-specific REVOKE. The runtime
# provisioning script must detect and reject this unsafe inherited access.
psql -v ON_ERROR_STOP=1 -c "GRANT SELECT ON public.ai_bd_site_canary TO PUBLIC"
if psql -v ON_ERROR_STOP=1 -f "$ROOT_DIR/scripts/provision-ai-business-director-readonly-role.sql" >/tmp/ai-bd-public-acl-test.log 2>&1; then
  echo "Runtime provisioning accepted a PUBLIC grant on a site-schema table." >&2
  exit 1
fi
psql -v ON_ERROR_STOP=1 -c "REVOKE SELECT ON public.ai_bd_site_canary FROM PUBLIC"
psql -v ON_ERROR_STOP=1 -f "$ROOT_DIR/scripts/provision-ai-business-director-readonly-role.sql"
psql -v ON_ERROR_STOP=1 -f "$ROOT_DIR/scripts/provision-ai-business-director-credential-writer-role.sql"
psql -v ON_ERROR_STOP=1 <<'SQL'
DO $provider_writer$
BEGIN
  IF NOT has_column_privilege('ai_bd_credential_writer', 'ai_business_director.integration_instances', 'id', 'SELECT')
     OR NOT has_column_privilege('ai_bd_credential_writer', 'ai_business_director.integration_instances', 'status', 'UPDATE')
     OR has_column_privilege('ai_bd_credential_writer', 'ai_business_director.integration_instances', 'tenant_id', 'UPDATE')
     OR has_column_privilege('ai_bd_credential_writer', 'ai_business_director.integration_instances', 'credential_ciphertext', 'SELECT')
     OR NOT has_table_privilege('ai_bd_credential_writer', 'ai_business_director.audit_events', 'INSERT')
     OR has_table_privilege('ai_bd_credential_writer', 'ai_business_director.audit_events', 'UPDATE') THEN
    RAISE EXCEPTION 'credential writer integration lifecycle grants exceed or miss the required allowlist';
  END IF;
END
$provider_writer$;
SQL
psql -v ON_ERROR_STOP=1 -f "$ROOT_DIR/scripts/provision-ai-business-director-profile-writer-role.sql"
psql -v ON_ERROR_STOP=1 -f "$ROOT_DIR/scripts/provision-ai-business-director-bootstrap-role.sql"
psql -v ON_ERROR_STOP=1 -f "$ROOT_DIR/scripts/disable-ai-business-director-bootstrap-role.sql"
bootstrap_disabled="$(psql -X -tA -v ON_ERROR_STOP=1 -c "SELECT (NOT rolcanlogin AND NOT rolbypassrls) FROM pg_roles WHERE rolname = 'ai_bd_bootstrap'")"
if [[ "$bootstrap_disabled" != "t" ]]; then
  echo "Bootstrap role was not disabled after the test." >&2
  exit 1
fi

export PGOPTIONS="-c search_path=ai_business_director,pg_catalog"

echo "Checking tenant constraints, financial invariants, immutable records, and RLS"

psql -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO tenants (slug, display_name) VALUES ('ci-tenant-a', 'CI Tenant A') RETURNING id AS tenant_a \gset
INSERT INTO tenants (slug, display_name) VALUES ('ci-tenant-b', 'CI Tenant B') RETURNING id AS tenant_b \gset

INSERT INTO owners (external_subject, display_name) VALUES ('ci-owner-a', 'CI Owner A') RETURNING id AS owner_a \gset
INSERT INTO owners (external_subject, display_name) VALUES ('ci-owner-b', 'CI Owner B') RETURNING id AS owner_b \gset
INSERT INTO owners (external_subject, display_name) VALUES ('ci-owner-revoked', 'CI Revoked Owner') RETURNING id AS owner_revoked \gset

INSERT INTO tenant_memberships (tenant_id, owner_id, role, status)
VALUES (:'tenant_a'::uuid, :'owner_a'::uuid, 'owner', 'active');
INSERT INTO tenant_memberships (tenant_id, owner_id, role, status)
VALUES (:'tenant_b'::uuid, :'owner_b'::uuid, 'owner', 'active');
INSERT INTO tenant_memberships (tenant_id, owner_id, role, status)
VALUES (:'tenant_a'::uuid, :'owner_revoked'::uuid, 'owner', 'revoked');

-- The dedicated credential writer can access only its authenticated tenant's
-- encrypted envelopes. It cannot read/write the business profile or site schema.
BEGIN;
SET LOCAL ROLE ai_bd_credential_writer;
SELECT set_config('app.actor_subject', 'ci-owner-a', true);
SELECT set_config('app.tenant_id', :'tenant_a', true);
INSERT INTO integration_instances
  (id, tenant_id, provider, display_name, status, capabilities, created_at)
VALUES
  (gen_random_uuid(), :'tenant_a'::uuid, 'ci-credential-writer', 'Credential Writer CI',
   'disconnected', '[]'::jsonb, now())
RETURNING id AS writer_integration \gset
UPDATE integration_instances
SET status = 'disconnected', connected_at = NULL, last_verified_at = NULL
WHERE id = :'writer_integration'::uuid AND tenant_id = :'tenant_a'::uuid;
INSERT INTO audit_events
  (id, tenant_id, actor_type, actor_id, event_type, entity_type, entity_id, safe_summary, correlation_id)
VALUES
  (gen_random_uuid(), :'tenant_a'::uuid, 'owner', :'owner_a',
   'ci.credential_writer', 'integration', :'writer_integration',
   'CI credential writer registration and audit grant check', 'ci-credential-writer');
INSERT INTO integration_credential_envelopes
  (tenant_id,integration_id,provider,purpose,envelope)
VALUES
  (:'tenant_a'::uuid,gen_random_uuid(),'ci-openai','provider_api_key',
   '{"version":1,"algorithm":"A256GCM","aadVersion":1,"keyId":"ci-key-v1","iv":"AAAAAAAAAAAAAAAA","ciphertext":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}'::jsonb)
RETURNING integration_id AS credential_integration \gset
SELECT set_config('ci.credential_integration', :'credential_integration', true);
UPDATE integration_credential_envelopes
SET envelope = envelope, expires_at = now() + interval '1 day', updated_at = now()
WHERE tenant_id = :'tenant_a'::uuid AND integration_id = :'credential_integration'::uuid;
DO $credential_writer$
DECLARE visible_rows integer;
BEGIN
  SELECT count(envelope) INTO visible_rows FROM integration_credential_envelopes;
  IF visible_rows <> 1 THEN
    RAISE EXCEPTION 'credential writer could not read its tenant-scoped ciphertext';
  END IF;
  IF NOT ai_business_director.lock_active_owner_membership(
    'ci-owner-a', current_setting('app.tenant_id')::uuid,
    (SELECT id FROM owners WHERE external_subject = 'ci-owner-a')
  ) THEN
    RAISE EXCEPTION 'credential writer could not safely lock its active owner membership';
  END IF;
  IF has_table_privilege(current_user,'ai_business_director.business_profiles','SELECT')
     OR has_table_privilege(current_user,'ai_business_director.business_profiles','UPDATE')
     OR has_table_privilege(current_user,'ai_business_director.integration_credential_envelopes','TRUNCATE') THEN
    RAISE EXCEPTION 'credential writer has privileges outside its narrow purpose';
  END IF;
  IF has_column_privilege(current_user,'ai_business_director.integration_credential_envelopes','tenant_id','UPDATE')
     OR has_column_privilege(current_user,'ai_business_director.integration_credential_envelopes','integration_id','UPDATE')
     OR has_column_privilege(current_user,'ai_business_director.integration_credential_envelopes','provider','UPDATE')
     OR has_column_privilege(current_user,'ai_business_director.integration_credential_envelopes','purpose','UPDATE')
     OR has_column_privilege(current_user,'ai_business_director.integration_credential_envelopes','created_at','UPDATE') THEN
    RAISE EXCEPTION 'credential writer must not update envelope identity or creation metadata';
  END IF;
  BEGIN
    UPDATE integration_credential_envelopes
    SET tenant_id = tenant_id
    WHERE integration_id = current_setting('ci.credential_integration')::uuid;
    RAISE EXCEPTION 'credential writer unexpectedly updated an identity column';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
  BEGIN
    INSERT INTO integration_credential_envelopes
      (tenant_id,integration_id,provider,purpose,envelope)
    VALUES
      ((SELECT id FROM tenants WHERE slug='ci-tenant-b'),gen_random_uuid(),'ci-openai','provider_api_key',
       '{"version":1,"algorithm":"A256GCM","aadVersion":1,"keyId":"ci-key-v1","iv":"AAAAAAAAAAAAAAAA","ciphertext":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"}'::jsonb);
    RAISE EXCEPTION 'cross-tenant credential insert was not rejected';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $credential_writer$;
ROLLBACK;

INSERT INTO business_profiles (tenant_id, industry, currency, timezone)
VALUES (:'tenant_a'::uuid, 'test', 'RUB', 'Europe/Moscow');
INSERT INTO business_profiles (tenant_id, industry, currency, timezone)
VALUES (:'tenant_b'::uuid, 'test', 'EUR', 'Europe/Berlin');

-- The dedicated profile writer can update only the aggregate economics JSON
-- and version for its active tenant, plus append an audit event.
BEGIN;
SET LOCAL ROLE ai_bd_profile_writer;
SELECT set_config('app.actor_subject', 'ci-owner-a', true);
SELECT set_config('app.tenant_id', :'tenant_a', true);
UPDATE business_profiles
SET profile = jsonb_set(profile, '{economics}', '{"source":"owner_provided"}'::jsonb, true),
    version = version + 1,
    updated_at = now()
WHERE tenant_id = :'tenant_a'::uuid;
INSERT INTO audit_events
  (tenant_id, actor_type, actor_id, event_type, entity_type, entity_id, safe_summary, correlation_id)
VALUES
  (:'tenant_a'::uuid, 'owner', :'owner_a', 'business_economics.updated',
   'business_profile', :'tenant_a', 'CI owner economics update', 'ci-profile-economics');
DO $profile_writer$
DECLARE visible_profiles integer;
BEGIN
  SELECT count(tenant_id) INTO visible_profiles FROM business_profiles;
  IF visible_profiles <> 1 THEN
    RAISE EXCEPTION 'profile writer must see only its tenant profile';
  END IF;
  IF NOT has_column_privilege(current_user,'ai_business_director.business_profiles','profile','UPDATE')
     OR has_column_privilege(current_user,'ai_business_director.business_profiles','currency','UPDATE')
     OR has_table_privilege(current_user,'ai_business_director.business_profiles','DELETE')
     OR NOT has_table_privilege(current_user,'ai_business_director.audit_events','INSERT')
     OR has_table_privilege(current_user,'ai_business_director.audit_events','UPDATE')
     OR has_table_privilege(current_user,'ai_business_director.audit_events','SELECT') THEN
    RAISE EXCEPTION 'profile writer privilege boundary is incorrect';
  END IF;
  BEGIN
    UPDATE business_profiles SET currency = currency;
    RAISE EXCEPTION 'profile writer unexpectedly changed the business currency';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $profile_writer$;
ROLLBACK;

INSERT INTO integration_connection_lifecycle
  (tenant_id, integration_id, provider, state, requested_capabilities, requested_scopes,
   granted_scopes, version, updated_at)
VALUES
  (:'tenant_a'::uuid, gen_random_uuid(), 'ci-provider', 'catalog_only',
   '["ci.read"]'::jsonb, '["ci:read"]'::jsonb, '[]'::jsonb, 1, now()),
  (:'tenant_b'::uuid, gen_random_uuid(), 'ci-provider', 'catalog_only',
   '["ci.read"]'::jsonb, '["ci:read"]'::jsonb, '[]'::jsonb, 1, now());

INSERT INTO integration_instances
  (tenant_id, provider, display_name, status, capabilities, connected_at)
VALUES
  (:'tenant_a'::uuid, 'demo-ads', 'CI Demo Ads', 'connected', '[]'::jsonb, now())
RETURNING id AS integration_a \gset

INSERT INTO budgets
  (tenant_id, name, scope, limit_minor, currency, period_start, period_end)
VALUES
  (:'tenant_a'::uuid, 'CI budget', 'tenant', 100000, 'RUB', now() - interval '1 day', now() + interval '30 days')
RETURNING id AS budget_a \gset

INSERT INTO permission_policies
  (tenant_id, integration_id, capability, resource_pattern, enabled, approval_mode,
   budget_limit_minor, currency, valid_from, created_by, budget_id)
VALUES
  (:'tenant_a'::uuid, :'integration_a'::uuid, 'ads.campaign.update', 'campaign-*',
   true, 'never', 80000, 'RUB', now() - interval '1 day', :'owner_a'::uuid, :'budget_a'::uuid)
RETURNING id AS policy_a \gset

INSERT INTO business_actions
  (tenant_id, integration_id, capability, resource_id, operation, parameters,
   estimated_amount_minor, currency, idempotency_key, action_fingerprint, requested_by, status)
VALUES
  (:'tenant_a'::uuid, :'integration_a'::uuid, 'ads.campaign.update', 'campaign-ci',
   'set_daily_budget', '{"dailyBudgetMinor":20000}'::jsonb,
   20000, 'RUB', 'ci-tenant-a:action-1', 'sha256:ci-action-1', 'ai', 'proposed')
RETURNING id AS action_a \gset

INSERT INTO budget_reservations
  (tenant_id, budget_id, policy_id, action_id, idempotency_key, amount_minor, currency, status)
VALUES
  (:'tenant_a'::uuid, :'budget_a'::uuid, :'policy_a'::uuid, :'action_a'::uuid,
   'ci-tenant-a:action-1', 20000, 'RUB', 'reserved')
RETURNING id AS reservation_a \gset

INSERT INTO budget_ledger
  (tenant_id, budget_id, reservation_id, action_id, policy_id, entry_type,
   amount_minor, currency, idempotency_key, safe_description)
VALUES
  (:'tenant_a'::uuid, :'budget_a'::uuid, :'reservation_a'::uuid, :'action_a'::uuid,
   :'policy_a'::uuid, 'reserve', 20000, 'RUB', 'ci-ledger-reserve-1', 'CI reservation');

-- Currency mismatch must fail at the composite budget/currency foreign key.
INSERT INTO business_actions
  (tenant_id, integration_id, capability, resource_id, operation, parameters,
   estimated_amount_minor, currency, idempotency_key, action_fingerprint, requested_by, status)
VALUES
  (:'tenant_a'::uuid, :'integration_a'::uuid, 'ads.campaign.update', 'campaign-ci-2',
   'set_daily_budget', '{}'::jsonb, 1000, 'USD', 'ci-tenant-a:action-2',
   'sha256:ci-action-2', 'ai', 'proposed')
RETURNING id AS action_currency_mismatch \gset

DO $currency$
DECLARE v_tenant uuid;
DECLARE v_budget uuid;
DECLARE v_policy uuid;
DECLARE v_action uuid;
BEGIN
  SELECT id INTO v_tenant FROM tenants WHERE slug = 'ci-tenant-a';
  SELECT id INTO v_budget FROM budgets WHERE tenant_id = v_tenant AND name = 'CI budget';
  SELECT id INTO v_policy FROM permission_policies WHERE tenant_id = v_tenant AND capability = 'ads.campaign.update';
  SELECT id INTO v_action FROM business_actions WHERE tenant_id = v_tenant AND idempotency_key = 'ci-tenant-a:action-2';
  BEGIN
    INSERT INTO budget_reservations
      (tenant_id, budget_id, policy_id, action_id, idempotency_key, amount_minor, currency, status)
    VALUES
      (v_tenant, v_budget, v_policy, v_action, 'ci-tenant-a:action-2', 1000, 'USD', 'reserved');
    RAISE EXCEPTION 'currency mismatch was not rejected';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
END $currency$;

-- Reservation idempotency key must match the persisted action key.
DO $idempotency$
DECLARE v_tenant uuid;
DECLARE v_budget uuid;
DECLARE v_policy uuid;
DECLARE v_action uuid;
BEGIN
  SELECT id INTO v_tenant FROM tenants WHERE slug = 'ci-tenant-a';
  SELECT id INTO v_budget FROM budgets WHERE tenant_id = v_tenant AND name = 'CI budget';
  SELECT id INTO v_policy FROM permission_policies WHERE tenant_id = v_tenant AND capability = 'ads.campaign.update';
  SELECT id INTO v_action FROM business_actions WHERE tenant_id = v_tenant AND idempotency_key = 'ci-tenant-a:action-1';
  BEGIN
    INSERT INTO budget_reservations
      (tenant_id, budget_id, policy_id, action_id, idempotency_key, amount_minor, currency, status)
    VALUES
      (v_tenant, v_budget, v_policy, v_action, 'ci-wrong-idempotency-key', 1000, 'RUB', 'reserved');
    RAISE EXCEPTION 'action idempotency mismatch was not rejected';
  EXCEPTION WHEN foreign_key_violation THEN
    NULL;
  END;
END $idempotency$;

-- One reservation cannot have two reserve ledger postings.
DO $ledger$
DECLARE v_tenant uuid;
DECLARE v_budget uuid;
DECLARE v_policy uuid;
DECLARE v_action uuid;
DECLARE v_reservation uuid;
BEGIN
  SELECT id INTO v_tenant FROM tenants WHERE slug = 'ci-tenant-a';
  SELECT id INTO v_budget FROM budgets WHERE tenant_id = v_tenant AND name = 'CI budget';
  SELECT id INTO v_policy FROM permission_policies WHERE tenant_id = v_tenant AND capability = 'ads.campaign.update';
  SELECT id INTO v_action FROM business_actions WHERE tenant_id = v_tenant AND idempotency_key = 'ci-tenant-a:action-1';
  SELECT id INTO v_reservation FROM budget_reservations WHERE tenant_id = v_tenant AND idempotency_key = 'ci-tenant-a:action-1';
  BEGIN
    INSERT INTO budget_ledger
      (tenant_id, budget_id, reservation_id, action_id, policy_id, entry_type,
       amount_minor, currency, idempotency_key, safe_description)
    VALUES
      (v_tenant, v_budget, v_reservation, v_action, v_policy, 'reserve', 20000, 'RUB',
       'ci-ledger-reserve-duplicate', 'must be rejected');
    RAISE EXCEPTION 'duplicate reserve ledger posting was not rejected';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END $ledger$;

INSERT INTO audit_events
  (tenant_id, actor_type, actor_id, event_type, entity_type, entity_id, safe_summary, correlation_id)
VALUES
  (:'tenant_a'::uuid, 'owner', :'owner_a', 'ci.test', 'tenant', :'tenant_a',
   'CI immutable audit event', 'ci-correlation');

INSERT INTO business_opportunities
  (tenant_id, id, category, title, description, detected_at, status, assessment,
   affected_metric_keys, evidence, assumptions, risks, suggested_next_step)
VALUES
  (:'tenant_a'::uuid, gen_random_uuid(), 'growth', 'Tenant A opportunity', 'A test opportunity.', now(), 'observed',
   '{"impact":80,"urgency":50,"confidence":70,"effort":20,"reversibility":"easy"}'::jsonb,
   '["leads"]'::jsonb, '[{"source":"ci","observedAt":"2026-12-24T10:00:00Z","summary":"Test evidence"}]'::jsonb,
   '["test assumption"]'::jsonb, '["test risk"]'::jsonb, 'Review the test opportunity'),
  (:'tenant_b'::uuid, gen_random_uuid(), 'growth', 'Tenant B opportunity', 'Another test opportunity.', now(), 'observed',
   '{"impact":20,"urgency":10,"confidence":50,"effort":20,"reversibility":"easy"}'::jsonb,
   '["sales"]'::jsonb, '[{"source":"ci","observedAt":"2026-12-24T10:00:00Z","summary":"Test evidence"}]'::jsonb,
   '["test assumption"]'::jsonb, '["test risk"]'::jsonb, 'Review the test opportunity');

INSERT INTO forecasts
  (tenant_id, metric_key, baseline, low_estimate, expected_estimate, high_estimate,
   unit, confidence, assumptions, issued_at, horizon_ends_at, evidence_references)
VALUES
  (:'tenant_a'::uuid, 'qualified_leads', 10, 15, 20, 25, 'count', 0.75,
   '["stable traffic"]'::jsonb, now() - interval '2 days', now() - interval '1 day',
   '["ci:search-performance"]'::jsonb)
RETURNING id AS forecast_a \gset

INSERT INTO actual_results
  (tenant_id, forecast_id, metric_key, actual_value, unit, measured_at, source_reference)
VALUES
  (:'tenant_a'::uuid, :'forecast_a'::uuid, 'qualified_leads', 18, 'count', now(), 'ci:actual');

DO $$
BEGIN
  BEGIN
    UPDATE budget_ledger SET safe_description = 'tampered'
    WHERE idempotency_key = 'ci-ledger-reserve-1';
    RAISE EXCEPTION 'budget ledger mutation was not rejected';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    NULL;
  END;
  BEGIN
    UPDATE audit_events SET safe_summary = 'tampered'
    WHERE event_type = 'ci.test';
    RAISE EXCEPTION 'audit event mutation was not rejected';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    NULL;
  END;
END $$;

INSERT INTO business_cycle_runs
  (tenant_id,id,state,generated_at,completed_at,selected_candidate_id,report)
VALUES
  (:'tenant_a'::uuid,gen_random_uuid(),'simulated',now(),now(),'ci-candidate',
   '{"executionBoundary":"simulation_only_real_actions_require_central_dispatcher"}'::jsonb)
RETURNING id AS cycle_run_a \gset

INSERT INTO business_cycle_run_events
  (tenant_id,run_id,id,sequence,event,entity_id,safe_summary,occurred_at)
VALUES
  (:'tenant_a'::uuid,:'cycle_run_a'::uuid,gen_random_uuid(),1,'cycle.started',
   :'cycle_run_a','CI cycle history event',now());

INSERT INTO ai_business_director_jobs
  (tenant_id,id,job_type,payload,dedupe_key,run_after)
VALUES
  (:'tenant_a'::uuid,gen_random_uuid(),'seo.daily_scan','{}'::jsonb,'ci-tenant-a:daily-scan',now()),
  (:'tenant_b'::uuid,gen_random_uuid(),'seo.daily_scan','{}'::jsonb,'ci-tenant-b:daily-scan',now());

INSERT INTO memory_records (tenant_id,memory_type,content,observed_at,expires_at)
VALUES
  (:'tenant_a'::uuid,'strategy','{"objective":"read-only pilot"}'::jsonb,now(),now()+interval '30 days'),
  (:'tenant_b'::uuid,'strategy','{"objective":"separate tenant"}'::jsonb,now(),now()+interval '30 days');

DO $cycle_immutability$
BEGIN
  BEGIN
    UPDATE business_cycle_run_events SET safe_summary = 'tampered'
    WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'ci-tenant-a');
    RAISE EXCEPTION 'cycle history event mutation was not rejected';
  EXCEPTION WHEN SQLSTATE '55000' THEN
    NULL;
  END;
END $cycle_immutability$;

CREATE ROLE ai_bd_runtime NOLOGIN NOBYPASSRLS;
GRANT USAGE ON SCHEMA ai_business_director TO ai_bd_runtime;
GRANT EXECUTE ON FUNCTION ai_business_director.lock_active_owner_membership(text,uuid,uuid) TO ai_bd_runtime;
GRANT SELECT ON tenants, owners TO ai_bd_runtime;
GRANT SELECT ON tenant_memberships TO ai_bd_runtime;
GRANT SELECT, INSERT, UPDATE ON business_profiles, integration_instances,
  permission_policies, budgets, proposals, approvals, business_actions,
  action_executions, forecasts, actual_results, memory_records,
  budget_reservations, tenant_execution_controls,
  integration_connection_lifecycle, business_opportunities,
  business_cycle_runs, ai_business_director_jobs TO ai_bd_runtime;
GRANT SELECT, INSERT ON budget_ledger, audit_events, business_cycle_run_events TO ai_bd_runtime;
GRANT DELETE ON memory_records TO ai_bd_runtime;

SELECT set_config('ci.tenant_a', :'tenant_a', false);
SELECT set_config('ci.tenant_b', :'tenant_b', false);

BEGIN;
SET LOCAL ROLE ai_bd_runtime;
SELECT set_config('app.tenant_id', :'tenant_a', true);
SELECT set_config('app.actor_subject', 'ci-owner-a', true);
SELECT set_config('app.tenant_id', '', true);

DO $membership$
DECLARE own_memberships integer;
DECLARE other_memberships integer;
BEGIN
  SELECT count(*) INTO own_memberships
  FROM tenants
  WHERE slug = 'ci-tenant-a';
  IF own_memberships <> 1 THEN
    RAISE EXCEPTION 'owner must discover its own active tenant before tenant context is set';
  END IF;

  SELECT count(*) INTO other_memberships
  FROM tenants
  WHERE slug = 'ci-tenant-b';
  IF other_memberships <> 0 THEN
    RAISE EXCEPTION 'owner self-lookup leaked another tenant';
  END IF;

  SELECT count(*) INTO own_memberships
  FROM owners
  WHERE external_subject = 'ci-owner-a';
  IF own_memberships <> 1 THEN
    RAISE EXCEPTION 'owner self-lookup should expose only its own owner record';
  END IF;

  SELECT count(*) INTO other_memberships
  FROM owners
  WHERE external_subject = 'ci-owner-b';
  IF other_memberships <> 0 THEN
    RAISE EXCEPTION 'owner self-lookup leaked another owner record';
  END IF;

  SELECT count(*) INTO own_memberships
  FROM tenant_memberships m JOIN owners o ON o.id = m.owner_id
  WHERE o.external_subject = 'ci-owner-a' AND m.tenant_id = current_setting('ci.tenant_b')::uuid;
  IF own_memberships <> 0 THEN
    RAISE EXCEPTION 'owner self-lookup exposed a membership for another subject';
  END IF;

  SELECT count(*) INTO own_memberships
  FROM tenant_memberships m JOIN owners o ON o.id = m.owner_id
  WHERE o.external_subject = 'ci-owner-a';
  IF own_memberships <> 1 THEN
    RAISE EXCEPTION 'owner self-lookup should expose exactly the authenticated owner membership';
  END IF;

  SELECT count(*) INTO other_memberships
  FROM tenant_memberships m JOIN owners o ON o.id = m.owner_id
  WHERE o.external_subject = 'ci-owner-b';
  IF other_memberships <> 0 THEN
    RAISE EXCEPTION 'owner self-lookup leaked another owner membership';
  END IF;

  PERFORM set_config('app.actor_subject', 'ci-owner-revoked', true);
  SELECT count(*) INTO other_memberships
  FROM tenant_memberships m JOIN owners o ON o.id = m.owner_id
  WHERE o.external_subject = 'ci-owner-revoked' AND m.status = 'active';
  IF other_memberships <> 0 THEN
    RAISE EXCEPTION 'revoked membership was treated as active';
  END IF;
  PERFORM set_config('app.actor_subject', 'ci-owner-a', true);
END $membership$;

SELECT set_config('app.tenant_id', :'tenant_a', true);

DO $tenant_rls$
DECLARE visible_tenants integer;
DECLARE visible_profiles integer;
BEGIN
  SELECT count(*) INTO visible_tenants FROM tenants;
  IF visible_tenants <> 1 THEN
    RAISE EXCEPTION 'tenant RLS leak: expected 1 tenant, saw %', visible_tenants;
  END IF;

  SELECT count(*) INTO visible_profiles FROM business_profiles;
  IF visible_profiles <> 1 THEN
    RAISE EXCEPTION 'business profile RLS leak: expected 1 row, saw %', visible_profiles;
  END IF;

  SELECT count(*) INTO visible_profiles FROM integration_connection_lifecycle;
  IF visible_profiles <> 1 THEN
    RAISE EXCEPTION 'integration lifecycle RLS leak: expected 1 row, saw %', visible_profiles;
  END IF;

  SELECT count(*) INTO visible_profiles FROM business_opportunities;
  IF visible_profiles <> 1 THEN
    RAISE EXCEPTION 'opportunity RLS leak: expected 1 row, saw %', visible_profiles;
  END IF;

  SELECT count(*) INTO visible_profiles FROM business_cycle_runs;
  IF visible_profiles <> 1 THEN
    RAISE EXCEPTION 'cycle history RLS leak: expected 1 row, saw %', visible_profiles;
  END IF;
  SELECT count(*) INTO visible_profiles FROM business_cycle_run_events;
  IF visible_profiles <> 1 THEN
    RAISE EXCEPTION 'cycle event RLS leak: expected 1 row, saw %', visible_profiles;
  END IF;
  SELECT count(*) INTO visible_profiles FROM ai_business_director_jobs;
  IF visible_profiles <> 1 THEN
    RAISE EXCEPTION 'job queue RLS leak: expected 1 row, saw %', visible_profiles;
  END IF;
  SELECT count(*) INTO visible_profiles FROM memory_records;
  IF visible_profiles <> 1 THEN
    RAISE EXCEPTION 'memory RLS leak: expected 1 row, saw %', visible_profiles;
  END IF;

  SELECT count(*) INTO visible_profiles
  FROM business_profiles
  WHERE tenant_id = current_setting('ci.tenant_b')::uuid;
  IF visible_profiles <> 0 THEN
    RAISE EXCEPTION 'cross-tenant profile became visible';
  END IF;

  SELECT count(*) INTO visible_profiles
  FROM integration_connection_lifecycle
  WHERE tenant_id = current_setting('ci.tenant_b')::uuid;
  IF visible_profiles <> 0 THEN
    RAISE EXCEPTION 'cross-tenant integration lifecycle became visible';
  END IF;

  SELECT count(*) INTO visible_profiles
  FROM business_opportunities
  WHERE tenant_id = current_setting('ci.tenant_b')::uuid;
  IF visible_profiles <> 0 THEN
    RAISE EXCEPTION 'cross-tenant opportunity became visible';
  END IF;

  SELECT count(*) INTO visible_profiles
  FROM business_cycle_runs
  WHERE tenant_id = current_setting('ci.tenant_b')::uuid;
  IF visible_profiles <> 0 THEN
    RAISE EXCEPTION 'cross-tenant cycle history became visible';
  END IF;
  SELECT count(*) INTO visible_profiles
  FROM business_cycle_run_events
  WHERE tenant_id = current_setting('ci.tenant_b')::uuid;
  IF visible_profiles <> 0 THEN
    RAISE EXCEPTION 'cross-tenant cycle events became visible';
  END IF;
  SELECT count(*) INTO visible_profiles
  FROM ai_business_director_jobs
  WHERE tenant_id = current_setting('ci.tenant_b')::uuid;
  IF visible_profiles <> 0 THEN
    RAISE EXCEPTION 'cross-tenant jobs became visible';
  END IF;
  SELECT count(*) INTO visible_profiles
  FROM memory_records
  WHERE tenant_id = current_setting('ci.tenant_b')::uuid;
  IF visible_profiles <> 0 THEN
    RAISE EXCEPTION 'cross-tenant memory became visible';
  END IF;

  BEGIN
    INSERT INTO memory_records (tenant_id, memory_type, content, observed_at)
    VALUES (current_setting('ci.tenant_b')::uuid, 'business', '{}'::jsonb, now());
    RAISE EXCEPTION 'cross-tenant insert was not rejected by RLS';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END $tenant_rls$;
ROLLBACK;

-- Verify the pilot runtime role is SELECT-only and still subject to RLS.
BEGIN;
SET LOCAL ROLE ai_bd_runtime_readonly;
SELECT set_config('app.tenant_id', '', true);
SELECT set_config('app.actor_subject', 'ci-owner-a', true);
DO $readonly$
DECLARE visible_owners integer;
DECLARE canary_select boolean;
DECLARE visible_memberships integer;
DECLARE visible_proposals integer;
DECLARE resolved_memberships integer;
DECLARE visible_tenants integer;
BEGIN
  SELECT count(*) INTO visible_owners FROM owners;
  IF visible_owners <> 1 THEN
    RAISE EXCEPTION 'read-only runtime must see only its own owner record, saw %', visible_owners;
  END IF;

  PERFORM m.tenant_id
  FROM tenant_memberships m
  JOIN owners o ON o.id = m.owner_id
  JOIN tenants t ON t.id = m.tenant_id
  WHERE o.external_subject = 'ci-owner-a'
    AND m.status = 'active'
    AND m.role = 'owner'
    AND t.status = 'active'
  ORDER BY m.created_at ASC, m.tenant_id ASC
  LIMIT 2;
  GET DIAGNOSTICS resolved_memberships = ROW_COUNT;
  IF resolved_memberships <> 1 THEN
    RAISE EXCEPTION 'read-only runtime could not resolve its active owner membership';
  END IF;
  PERFORM set_config('app.tenant_id', current_setting('ci.tenant_a'), true);
  IF NOT ai_business_director.lock_active_owner_membership(
    'ci-owner-a', current_setting('ci.tenant_a')::uuid,
    (SELECT id FROM owners WHERE external_subject = 'ci-owner-a')
  ) THEN
    RAISE EXCEPTION 'read-only runtime could not safely lock its active owner membership';
  END IF;

  PERFORM set_config('app.actor_subject', 'ci-owner-revoked', true);
  IF ai_business_director.lock_active_owner_membership(
    'ci-owner-revoked', current_setting('ci.tenant_a')::uuid,
    (SELECT id FROM owners WHERE external_subject = 'ci-owner-revoked')
  ) THEN
    RAISE EXCEPTION 'membership lock helper accepted a revoked owner';
  END IF;
  PERFORM set_config('app.actor_subject', 'ci-owner-a', true);
  PERFORM set_config('app.tenant_id', '', true);

  SELECT count(*) INTO visible_tenants FROM tenants;
  IF visible_tenants <> 1 THEN
    RAISE EXCEPTION 'read-only runtime must discover only its own active tenant, saw %', visible_tenants;
  END IF;

  SELECT count(*) INTO visible_memberships FROM tenant_memberships;
  IF visible_memberships <> 1 THEN
    RAISE EXCEPTION 'read-only runtime must see only its own tenant membership, saw %', visible_memberships;
  END IF;

  PERFORM set_config('app.tenant_id', current_setting('ci.tenant_a'), true);

  SELECT count(*) INTO visible_proposals FROM proposals;
  IF visible_proposals <> 0 THEN
    RAISE EXCEPTION 'read-only runtime unexpectedly sees proposals in empty test tenant';
  END IF;

  SELECT has_table_privilege(current_user, 'public.ai_bd_site_canary', 'SELECT') INTO canary_select;
  IF canary_select OR has_schema_privilege(current_user, 'public', 'CREATE') THEN
    RAISE EXCEPTION 'runtime role must not read or create objects in the site public schema';
  END IF;

  IF has_column_privilege(current_user, 'ai_business_director.integration_instances', 'credential_ciphertext', 'SELECT')
     OR has_column_privilege(current_user, 'ai_business_director.integration_instances', 'credential_key_version', 'SELECT') THEN
    RAISE EXCEPTION 'read-only runtime must not read encrypted integration credentials';
  END IF;

  IF NOT has_table_privilege(current_user, 'ai_business_director.proposals', 'SELECT')
     OR has_table_privilege(current_user, 'ai_business_director.proposals', 'INSERT')
     OR has_table_privilege(current_user, 'ai_business_director.proposals', 'UPDATE')
     OR has_table_privilege(current_user, 'ai_business_director.proposals', 'DELETE') THEN
    RAISE EXCEPTION 'pilot runtime role must be SELECT-only';
  END IF;
END $readonly$;
ROLLBACK;

SELECT 'PostgreSQL migrations, schema isolation, financial constraints, immutable records, tenant RLS and read-only role passed.' AS result;
DROP TABLE IF EXISTS public.ai_bd_site_canary;
SQL

# Concurrent reservation simulation: two 60,000 requests compete for one
# 100,000 tenant budget and an 80,000 policy ceiling. Exactly one may reserve.
psql -v ON_ERROR_STOP=1 <<'SQL'
INSERT INTO business_actions
  (tenant_id, integration_id, capability, resource_id, operation, parameters,
   estimated_amount_minor, currency, idempotency_key, action_fingerprint, requested_by, status)
SELECT t.id, i.id, 'ads.campaign.update', 'campaign-ci-concurrent-1',
       'set_daily_budget', '{}'::jsonb, 60000, 'RUB', 'ci-concurrent-1',
       'sha256:ci-concurrent-1', 'ai', 'proposed'
FROM tenants t CROSS JOIN integration_instances i
WHERE t.slug = 'ci-tenant-a' AND i.provider = 'demo-ads' AND i.display_name = 'CI Demo Ads';

INSERT INTO business_actions
  (tenant_id, integration_id, capability, resource_id, operation, parameters,
   estimated_amount_minor, currency, idempotency_key, action_fingerprint, requested_by, status)
SELECT t.id, i.id, 'ads.campaign.update', 'campaign-ci-concurrent-2',
       'set_daily_budget', '{}'::jsonb, 60000, 'RUB', 'ci-concurrent-2',
       'sha256:ci-concurrent-2', 'ai', 'proposed'
FROM tenants t CROSS JOIN integration_instances i
WHERE t.slug = 'ci-tenant-a' AND i.provider = 'demo-ads' AND i.display_name = 'CI Demo Ads';
SQL

reserve_concurrently() {
  local action_key="$1"
  psql -v ON_ERROR_STOP=1 -v action_key="$action_key" <<'SQL'
SELECT set_config('ci.action_key', :'action_key', false);
DO $reserve$
DECLARE
  v_tenant uuid;
  v_action business_actions%ROWTYPE;
  v_budget_id uuid;
  v_policy_id uuid;
  v_reservation_id uuid;
  v_budget_limit bigint;
  v_spent bigint;
  v_budget_currency char(3);
  v_policy_limit bigint;
  v_policy_currency char(3);
  v_total_reserved bigint;
  v_policy_reserved bigint;
  v_policy_spent bigint;
BEGIN
  SELECT id INTO v_tenant FROM tenants WHERE slug = 'ci-tenant-a';
  SELECT * INTO v_action
  FROM business_actions
  WHERE tenant_id = v_tenant AND idempotency_key = current_setting('ci.action_key')
  FOR UPDATE;

  SELECT b.id, b.limit_minor, b.spent_minor, b.currency,
         p.id, p.budget_limit_minor, p.currency
  INTO v_budget_id, v_budget_limit, v_spent, v_budget_currency,
       v_policy_id, v_policy_limit, v_policy_currency
  FROM budgets b
  JOIN permission_policies p
    ON p.tenant_id = b.tenant_id AND p.budget_id = b.id
  WHERE b.tenant_id = v_tenant AND b.name = 'CI budget'
  FOR UPDATE OF b, p;

  PERFORM pg_sleep(1);

  SELECT COALESCE(SUM(amount_minor), 0) INTO v_total_reserved
  FROM budget_reservations
  WHERE tenant_id = v_tenant AND budget_id = v_budget_id AND status = 'reserved';

  SELECT COALESCE(SUM(amount_minor), 0) INTO v_policy_reserved
  FROM budget_reservations
  WHERE tenant_id = v_tenant AND budget_id = v_budget_id
    AND policy_id = v_policy_id AND status = 'reserved';

  SELECT COALESCE(SUM(amount_minor), 0) INTO v_policy_spent
  FROM budget_ledger
  WHERE tenant_id = v_tenant AND budget_id = v_budget_id
    AND policy_id = v_policy_id AND entry_type = 'settle';

  IF v_action.estimated_amount_minor = 60000
     AND v_action.currency = v_budget_currency
     AND v_action.currency = v_policy_currency
     AND v_spent + v_total_reserved + v_action.estimated_amount_minor <= v_budget_limit
     AND v_policy_spent + v_policy_reserved + v_action.estimated_amount_minor <= v_policy_limit
  THEN
    INSERT INTO budget_reservations
      (tenant_id, budget_id, policy_id, action_id, idempotency_key, amount_minor, currency, status)
    VALUES
      (v_tenant, v_budget_id, v_policy_id, v_action.id, v_action.idempotency_key,
       v_action.estimated_amount_minor, v_action.currency, 'reserved')
    RETURNING id INTO v_reservation_id;

    INSERT INTO budget_ledger
      (tenant_id, budget_id, reservation_id, action_id, policy_id, entry_type, amount_minor,
       currency, idempotency_key, safe_description)
    VALUES
      (v_tenant, v_budget_id, v_reservation_id, v_action.id, v_policy_id, 'reserve',
       v_action.estimated_amount_minor, v_action.currency,
       'ci-concurrent-ledger:' || v_action.idempotency_key, 'Concurrent CI reservation');
  ELSE
    RAISE NOTICE 'Budget reservation denied for % due to concurrent ceiling.', v_action.idempotency_key;
  END IF;
END $reserve$;
SQL
}

reserve_concurrently "ci-concurrent-1" > /tmp/ci-reserve-1.log &
reserve_pid_1=$!
reserve_concurrently "ci-concurrent-2" > /tmp/ci-reserve-2.log &
reserve_pid_2=$!
wait "$reserve_pid_1"
wait "$reserve_pid_2"

concurrent_reserved="$(psql -X -tA -c "SELECT COALESCE(SUM(amount_minor), 0) FROM budget_reservations WHERE tenant_id = (SELECT id FROM tenants WHERE slug = 'ci-tenant-a') AND idempotency_key IN ('ci-concurrent-1','ci-concurrent-2')")"
if [[ "$concurrent_reserved" != "60000" ]]; then
  echo "Concurrent reservation safety failed; expected 60000, got '${concurrent_reserved}'."
  cat /tmp/ci-reserve-1.log /tmp/ci-reserve-2.log
  exit 1
fi


# The migration credential is a temporary operator credential, not a runtime role.
psql -v ON_ERROR_STOP=1 -f "$ROOT_DIR/scripts/disable-ai-business-director-migrator-role.sql"
migrator_disabled="$(psql -X -tA -v ON_ERROR_STOP=1 -c "SELECT (NOT rolcanlogin AND NOT rolbypassrls) FROM pg_roles WHERE rolname = 'ai_bd_migrator'")"
if [[ "$migrator_disabled" != "t" ]]; then
  echo "Migration role was not disabled after the test." >&2
  exit 1
fi

# The SECURITY DEFINER membership lock must still work after the migration
# role loses BYPASSRLS, with the helper owner subject to FORCE RLS.
psql -v ON_ERROR_STOP=1 <<'SQL'
BEGIN;
SET LOCAL ROLE ai_bd_runtime_readonly;
SELECT set_config('app.actor_subject', 'ci-owner-a', true);
SELECT id AS lock_tenant_id FROM tenants WHERE slug = 'ci-tenant-a' \gset
SELECT set_config('app.tenant_id', :'lock_tenant_id', true);
SELECT id AS lock_owner_id FROM owners WHERE external_subject = 'ci-owner-a' \gset
DO $post_migration_lock$
DECLARE authorized boolean;
BEGIN
  SELECT ai_business_director.lock_active_owner_membership(
    'ci-owner-a',
    current_setting('app.tenant_id')::uuid,
    (SELECT id FROM owners WHERE external_subject = 'ci-owner-a')
  ) INTO authorized;
  IF NOT authorized THEN
    RAISE EXCEPTION 'membership lock helper failed after migration role lost BYPASSRLS';
  END IF;
END $post_migration_lock$;
ROLLBACK;
SQL
