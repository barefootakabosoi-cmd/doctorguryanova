-- Keep OAuth application credentials distinct from issued OAuth tokens and API keys.
ALTER TABLE ai_business_director.integration_credential_envelopes
  DROP CONSTRAINT IF EXISTS integration_credential_envelopes_purpose_check;

ALTER TABLE ai_business_director.integration_credential_envelopes
  ADD CONSTRAINT integration_credential_envelopes_purpose_check
  CHECK (purpose IN ('oauth_tokens', 'oauth_client_credentials', 'pkce_verifier', 'provider_api_key'));
