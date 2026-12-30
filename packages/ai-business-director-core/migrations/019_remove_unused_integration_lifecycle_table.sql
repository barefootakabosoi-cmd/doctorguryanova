-- The parallel lifecycle table was never used by Production routes and contains no rows.
-- Keep integration_instances as the single canonical connection record.
DROP TABLE IF EXISTS ai_business_director.integration_connection_lifecycle;
