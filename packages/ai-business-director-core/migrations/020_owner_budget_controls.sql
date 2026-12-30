-- Extend the isolated owner settings writer with narrowly scoped budget/policy management.
-- No provider credential columns, table ownership, DELETE, TRUNCATE, or unrelated schemas.

DO $grants$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='ai_bd_profile_writer') THEN
    EXECUTE 'GRANT SELECT (timezone) ON ai_business_director.business_profiles TO ai_bd_profile_writer';
    EXECUTE 'GRANT SELECT (tenant_id, id, provider, status, capabilities) ON ai_business_director.integration_instances TO ai_bd_profile_writer';
    EXECUTE 'GRANT SELECT (tenant_id, id, scope, limit_minor, spent_minor, currency, period_start, period_end, status) ON ai_business_director.budgets TO ai_bd_profile_writer';
    EXECUTE 'GRANT INSERT (tenant_id, name, scope, limit_minor, currency, period_start, period_end, status) ON ai_business_director.budgets TO ai_bd_profile_writer';
    EXECUTE 'GRANT UPDATE (name, scope, limit_minor, period_start, period_end, status) ON ai_business_director.budgets TO ai_bd_profile_writer';
    EXECUTE 'GRANT SELECT (tenant_id, id, integration_id, capability, resource_pattern, enabled, approval_mode, max_amount_minor, budget_limit_minor, currency, valid_from, valid_until, revoked_at, budget_id, created_at) ON ai_business_director.permission_policies TO ai_bd_profile_writer';
    EXECUTE 'GRANT INSERT (tenant_id, integration_id, capability, resource_pattern, enabled, approval_mode, max_amount_minor, approval_threshold_minor, budget_limit_minor, currency, valid_from, valid_until, created_by, budget_id) ON ai_business_director.permission_policies TO ai_bd_profile_writer';
    EXECUTE 'GRANT UPDATE (enabled, approval_mode, max_amount_minor, approval_threshold_minor, budget_limit_minor, currency, valid_from, valid_until, revoked_at, budget_id) ON ai_business_director.permission_policies TO ai_bd_profile_writer';
    EXECUTE 'GRANT SELECT (tenant_id, budget_id, entry_type, amount_minor, created_at) ON ai_business_director.budget_ledger TO ai_bd_profile_writer';
    EXECUTE 'GRANT SELECT (tenant_id, budget_id, amount_minor, status, created_at) ON ai_business_director.budget_reservations TO ai_bd_profile_writer';
  END IF;
END
$grants$;
