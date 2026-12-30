import type { OAuthClientCredentials } from "../../../packages/ai-business-director-integration-lifecycle/src/credential-vault";

export interface SearchProviderCredentialAccess {
  tenantId: string;
  withGoogleSearchConsole<T>(callback: (credentials: OAuthClientCredentials) => Promise<T>): Promise<T | null>;
  withYandexWebmaster<T>(callback: (token: string) => Promise<T>): Promise<T | null>;
}
