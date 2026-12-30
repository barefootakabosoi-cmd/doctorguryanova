import type { OAuthClientCredentials } from "../../../packages/ai-business-director-integration-lifecycle/src/credential-vault";
import type { MetrikaConfig } from "../metrika-client";

export interface SearchProviderCredentialAccess {
  tenantId: string;
  withGoogleSearchConsole<T>(callback: (credentials: OAuthClientCredentials) => Promise<T>): Promise<T | null>;
  withYandexWebmaster<T>(callback: (token: string) => Promise<T>): Promise<T | null>;
  withYandexMetrika<T>(callback: (config: MetrikaConfig) => Promise<T>): Promise<T | null>;
  withYandexDirect<T>(callback: (token: string) => Promise<T>): Promise<T | null>;
}
