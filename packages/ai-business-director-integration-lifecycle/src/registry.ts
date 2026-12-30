/**
 * Canonical catalog for owner-managed external integrations.
 *
 * The registry describes setup UX and permitted capabilities only. Provider
 * adapters remain responsible for API protocol details. Secret values are
 * never part of this catalog and must be stored through the tenant vault.
 */
export type IntegrationAuthMode = "api_token" | "oauth2" | "credential_bundle" | "service_config";
export type IntegrationFieldKind = "secret" | "text" | "url";

export interface IntegrationSetupField {
  key: string;
  label: string;
  kind: IntegrationFieldKind;
  required: boolean;
  help: string;
}

export interface IntegrationDefinition {
  provider: string;
  displayName: string;
  category: "analytics" | "search" | "advertising" | "ai" | "communications" | "infrastructure" | "developer";
  authMode: IntegrationAuthMode;
  fields: readonly IntegrationSetupField[];
  capabilities: readonly string[];
  readOnlyByDefault: boolean;
  externalSideEffects: boolean;
  documentationUrl?: string;
}

const secret = (key: string, label: string, help: string): IntegrationSetupField =>
  ({ key, label, kind: "secret", required: true, help });
const text = (key: string, label: string, help: string, required = true): IntegrationSetupField =>
  ({ key, label, kind: "text", required, help });

export const INTEGRATION_REGISTRY: readonly IntegrationDefinition[] = [
  {
    provider: "yandex_metrika", displayName: "Яндекс Метрика", category: "analytics",
    authMode: "credential_bundle",
    fields: [
      secret("oauthToken", "OAuth-токен", "Токен с правами чтения статистики и управления доступом к счётчику."),
      text("counterId", "Номер счётчика", "ID счётчика Метрики."),
    ],
    capabilities: ["analytics.read", "goals.read", "traffic.read"],
    readOnlyByDefault: true, externalSideEffects: false,
    documentationUrl: "https://yandex.ru/dev/metrika/",
  },
  {
    provider: "yandex_webmaster", displayName: "Яндекс Вебмастер", category: "search",
    authMode: "api_token",
    fields: [secret("accessToken", "OAuth-токен", "Токен с правами webmaster:hostinfo и webmaster:verify.")],
    capabilities: ["search_queries.read", "indexing.read", "site_diagnostics.read"],
    readOnlyByDefault: true, externalSideEffects: false,
    documentationUrl: "https://yandex.ru/dev/webmaster/",
  },
  {
    provider: "yandex_direct", displayName: "Яндекс Директ", category: "advertising",
    authMode: "credential_bundle",
    fields: [
      secret("accessToken", "OAuth-токен", "Токен Яндекс Директа."),
      text("clientLogin", "Логин клиента", "Client-Login из кабинета Директа."),
    ],
    capabilities: ["campaigns.read", "reports.read", "spend.read"],
    readOnlyByDefault: true, externalSideEffects: false,
    documentationUrl: "https://yandex.ru/dev/direct/",
  },
  {
    provider: "yandex_wordstat", displayName: "Яндекс Wordstat", category: "search",
    authMode: "api_token",
    fields: [secret("accessToken", "OAuth-токен", "Токен для API Яндекс Директа с доступом к Wordstat.")],
    capabilities: ["keyword_demand.read", "regional_demand.read"],
    readOnlyByDefault: true, externalSideEffects: false,
    documentationUrl: "https://yandex.ru/dev/direct/",
  },
  {
    provider: "google_search_console", displayName: "Google Search Console", category: "search",
    authMode: "credential_bundle",
    fields: [
      text("clientId", "OAuth Client ID", "Идентификатор OAuth-клиента Google."),
      secret("clientSecret", "OAuth Client Secret", "Секрет OAuth-клиента Google."),
      secret("refreshToken", "Refresh Token", "Токен обновления с доступом webmasters.readonly."),
      text("propertyUrl", "Свойство сайта", "URL-префикс или доменное свойство, доступное этому аккаунту."),
    ],
    capabilities: ["search_queries.read", "search_performance.read"],
    readOnlyByDefault: true, externalSideEffects: false,
    documentationUrl: "https://developers.google.com/webmaster-tools",
  },
  {
    provider: "google_analytics", displayName: "Google Analytics 4", category: "analytics",
    authMode: "credential_bundle",
    fields: [
      text("clientId", "OAuth Client ID", "Идентификатор OAuth-клиента Google."),
      secret("clientSecret", "OAuth Client Secret", "Секрет OAuth-клиента Google."),
      secret("refreshToken", "Refresh Token", "Токен обновления с read-only доступом к Analytics."),
      text("propertyId", "Property ID", "Идентификатор ресурса GA4."),
    ],
    capabilities: ["analytics.read", "conversions.read", "audiences.read"],
    readOnlyByDefault: true, externalSideEffects: false,
    documentationUrl: "https://developers.google.com/analytics",
  },
  {
    provider: "gigachat", displayName: "GigaChat", category: "ai",
    authMode: "api_token",
    fields: [secret("apiKey", "Authorization Key", "Ключ GigaChat. Генерация дополнительно ограничивается бюджетом и разрешениями.")],
    capabilities: ["model.catalog.read", "model.generate"],
    readOnlyByDefault: false, externalSideEffects: false,
    documentationUrl: "https://developers.sber.ru/docs/ru/gigachat/overview",
  },
  {
    provider: "proxyapi", displayName: "ProxyAPI", category: "ai",
    authMode: "api_token",
    fields: [secret("apiKey", "API-ключ", "Ключ совместимого API-провайдера.")],
    capabilities: ["model.catalog.read", "model.generate"],
    readOnlyByDefault: false, externalSideEffects: false,
  },
  {
    provider: "telegram", displayName: "Telegram", category: "communications",
    authMode: "api_token",
    fields: [secret("botToken", "Токен бота", "Токен BotFather. Отправка сообщений должна требовать отдельного разрешения.")],
    capabilities: ["bot.identity.read", "messages.send"],
    readOnlyByDefault: false, externalSideEffects: true,
    documentationUrl: "https://core.telegram.org/bots/api",
  },
  {
    provider: "github", displayName: "GitHub", category: "developer",
    authMode: "credential_bundle",
    fields: [
      secret("accessToken", "Fine-grained access token", "Предпочтителен токен с минимальными правами на выбранный репозиторий."),
      text("repository", "Репозиторий", "Формат owner/repository."),
    ],
    capabilities: ["repository.read", "pull_requests.create"],
    readOnlyByDefault: true, externalSideEffects: true,
    documentationUrl: "https://docs.github.com/",
  },
  {
    provider: "smtp", displayName: "Почта (SMTP)", category: "communications",
    authMode: "credential_bundle",
    fields: [
      text("host", "SMTP-сервер", "Имя SMTP-сервера."),
      text("port", "Порт", "Порт SMTP."),
      text("username", "Логин", "Учётная запись SMTP."),
      secret("password", "Пароль", "Пароль или app password."),
    ],
    capabilities: ["email.send"],
    readOnlyByDefault: false, externalSideEffects: true,
  },
  {
    provider: "upstash_redis", displayName: "Upstash Redis", category: "infrastructure",
    authMode: "credential_bundle",
    fields: [
      text("restUrl", "REST URL", "Адрес REST API базы Redis."),
      secret("restToken", "REST Token", "Токен с минимально необходимыми правами."),
    ],
    capabilities: ["cache.read", "cache.write"],
    readOnlyByDefault: false, externalSideEffects: true,
    documentationUrl: "https://upstash.com/docs/redis",
  },
] as const;

export function getIntegrationDefinition(provider: string): IntegrationDefinition | undefined {
  return INTEGRATION_REGISTRY.find((item) => item.provider === provider);
}

export function listIntegrationDefinitions(category?: IntegrationDefinition["category"]): readonly IntegrationDefinition[] {
  return category
    ? INTEGRATION_REGISTRY.filter((item) => item.category === category)
    : INTEGRATION_REGISTRY;
}
