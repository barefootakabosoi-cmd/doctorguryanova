// Integration state checks — what's connected and what's not
// Presence of env vars alone does NOT mean "Подключено";
// it means "partial" until a real API response confirms connectivity.
import type { IntegrationsData, IntegrationState, SourceState } from "./types";
import { memo } from "./cache";

const INT_CACHE_TTL = 60_000;

export async function getIntegrationsData(): Promise<IntegrationsData> {
  return memo("integrations:data", INT_CACHE_TTL, async () => {
    const integrations: IntegrationState[] = [];

    // Yandex Metrika — needs both token and counter
    const metrikaToken = process.env.YANDEX_METRIKA_TOKEN;
    const metrikaCounter = process.env.YANDEX_METRIKA_COUNTER_ID;
    if (metrikaToken && metrikaCounter) {
      integrations.push({
        id: "yandex-metrika",
        label: "Яндекс.Метрика",
        status: "partial",
        message: "credentials заданы; доступ проверяется при фактическом запросе",
        capabilities: ["visits", "users", "pageviews", "traffic-sources", "search-phrases", "goals"],
      });
    } else {
      integrations.push({
        id: "yandex-metrika",
        label: "Яндекс.Метрика",
        status: "not-configured",
        message: "YANDEX_METRIKA_TOKEN и YANDEX_METRIKA_COUNTER_ID не заданы",
        capabilities: [],
      });
    }

    // Yandex Direct
    const directToken = process.env.YANDEX_DIRECT_TOKEN;
    if (directToken) {
      integrations.push({
        id: "yandex-direct",
        label: "Яндекс.Директ",
        status: "partial",
        message: "credentials заданы; доступ проверяется при фактическом запросе",
        capabilities: ["campaign-report"],
      });
    } else {
      integrations.push({
        id: "yandex-direct",
        label: "Яндекс.Директ",
        status: "not-configured",
        message: "YANDEX_DIRECT_TOKEN не задан",
        capabilities: [],
      });
    }

    // Redis — needs both URL and token
    const redisUrl = process.env.KV_REST_API_URL;
    const redisToken = process.env.KV_REST_API_TOKEN;
    if (redisUrl && redisToken) {
      integrations.push({
        id: "redis",
        label: "Redis (KV)",
        status: "partial",
        message: "credentials заданы; доступ проверяется при фактическом запросе",
        capabilities: ["posts", "editorial", "booking", "paid"],
      });
    } else {
      integrations.push({
        id: "redis",
        label: "Redis (KV)",
        status: "not-configured",
        message: "KV_REST_API_URL и KV_REST_API_TOKEN не заданы",
        capabilities: [],
      });
    }

    // Google Search Console — OAuth refresh token is required for server-side read-only access.
    const gscConfigured = Boolean(
      process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_ID &&
      process.env.GOOGLE_SEARCH_CONSOLE_CLIENT_SECRET &&
      process.env.GOOGLE_SEARCH_CONSOLE_REFRESH_TOKEN
    );
    integrations.push({
      id: "google-search-console",
      label: "Google Search Console",
      status: gscConfigured ? "partial" : "not-configured",
      message: gscConfigured
        ? "OAuth credentials заданы; доступ и свойство проверяются при фактическом запросе"
        : "Google Search Console не подключён — требуются GOOGLE_SEARCH_CONSOLE_CLIENT_ID, CLIENT_SECRET и REFRESH_TOKEN",
      capabilities: gscConfigured ? ["search-queries", "impressions", "clicks", "ctr", "position"] : [],
    });

    // Yandex Webmaster — OAuth token; user and host can be discovered automatically.
    const yandexWebmasterToken = process.env.YANDEX_WEBMASTER_TOKEN;
    integrations.push({
      id: "yandex-webmaster",
      label: "Яндекс.Вебмастер",
      status: yandexWebmasterToken ? "partial" : "not-configured",
      message: yandexWebmasterToken
        ? "OAuth token задан; права на сайт проверяются при фактическом запросе"
        : "Яндекс.Вебмастер не подключён — не задан YANDEX_WEBMASTER_TOKEN",
      capabilities: yandexWebmasterToken ? ["search-queries", "impressions", "clicks", "average-position"] : [],
    });

    // Email (SMTP) — needs host, user, and pass
    const smtpHost = process.env.SMTP_HOST;
    const smtpUser = process.env.SMTP_USER;
    const smtpPass = process.env.SMTP_PASS;
    if (smtpHost && smtpUser && smtpPass) {
      integrations.push({
        id: "email",
        label: "Email (SMTP)",
        status: "partial",
        message: "credentials заданы; доступ проверяется при фактическом запросе",
        capabilities: ["notifications"],
      });
    } else {
      const missing = [
        !smtpHost && "SMTP_HOST",
        !smtpUser && "SMTP_USER",
        !smtpPass && "SMTP_PASS",
      ].filter(Boolean).join(", ");
      integrations.push({
        id: "email",
        label: "Email (SMTP)",
        status: "not-configured",
        message: `SMTP не настроен: отсутствуют ${missing}`,
        capabilities: [],
      });
    }

    return { generatedAt: new Date().toISOString(), integrations };
  });
}
