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

    // Google Search Console — not configured (no OAuth setup in cabinet)
    integrations.push({
      id: "google-search-console",
      label: "Google Search Console",
      status: "not-configured",
      message: "API не подключён — данные недоступны; требуется OAuth-настройка",
      capabilities: [],
    });

    // Yandex Webmaster — not configured (no OAuth setup in cabinet)
    integrations.push({
      id: "yandex-webmaster",
      label: "Яндекс.Вебмастер",
      status: "not-configured",
      message: "API не подключён — данные недоступны; требуется OAuth-настройка",
      capabilities: [],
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
