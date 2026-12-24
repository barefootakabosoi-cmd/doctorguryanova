-- Bound tenant memory payloads and make retention rules enforceable in PostgreSQL.
ALTER TABLE memory_records
  ADD CONSTRAINT memory_records_content_object
    CHECK (jsonb_typeof(content) = 'object' AND octet_length(content::text) <= 65536),
  ADD CONSTRAINT memory_records_retention_window
    CHECK (expires_at IS NULL OR expires_at > observed_at),
  ADD CONSTRAINT memory_records_source_reference_size
    CHECK (source_reference IS NULL OR length(source_reference) <= 500);

CREATE INDEX memory_records_expiry
  ON memory_records(tenant_id, expires_at)
  WHERE expires_at IS NOT NULL;
