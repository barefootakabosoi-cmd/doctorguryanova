"use client";

import { useEffect, useState } from "react";
import BusinessDirectorChat from "./chat-panel";
import ModelSettingsPanel from "./model-settings-panel";
import BudgetControlsPanel from "./budget-controls-panel";

type Status = {
  status: "connected" | "unavailable";
  database?: string;
  code?: string;
  environment?: string;
  migrations: "applied" | "not_applied";
  migrationCount?: number;
  tenant: "provisioned" | "not_provisioned" | "selection_required";
  bootstrapAvailable?: boolean;
  execution: "disabled";
};

type IntegrationCheck = {
  provider: string;
  state: "healthy" | "missing_configuration" | "failed" | "not_checked";
  checkedAt: string;
  latencyMs?: number;
  safeCode?: string;
};

type OwnerConsoleSnapshot = {
  tenantId: string;
  generatedAt: string;
  overview: {
    opportunities: Array<{ id: string; title: string; status: string }>;
    proposals: Array<{ id: string; title: string; status: string }>;
    executions: Array<{ id: string; status: string; createdAt: string }>;
    integrations: Array<{ id: string; provider: string; status: string }>;
    budgets: Array<{ id: string; currency: string; limitMinor: number; spentMinor: number; committedMinor: number }>;
    alerts: Array<{ id: string; title: string; severity: string }>;
    auditEvents: Array<{ id: string; eventType: string; occurredAt: string }>;
    cycleRuns: Array<{ id: string; state: string; generatedAt: string }>;
  };
};

const sources = [
  { name: "Яндекс Метрика", detail: "Посещения и агрегированные конверсии" },
  { name: "Яндекс Вебмастер", detail: "Индексация и поисковые запросы" },
  { name: "Google Search Console", detail: "Показы, клики и позиции в поиске" },
  { name: "Яндекс Директ", detail: "Статистика рекламных кампаний — без управления расходами" },
  { name: "Сайт и SEO-аудит", detail: "Страницы, метаданные, индексация и технические сигналы" },
];

function labelStatus(value: string) {
  const labels: Record<string, string> = {
    pending: "Ожидает",
    awaiting_approval: "Ожидает согласования",
    approved: "Одобрено",
    rejected: "Отклонено",
    active: "Активно",
    connected: "Подключено",
    healthy: "Работает",
    failed: "Ошибка",
    paused: "Приостановлено",
    completed: "Завершено",
    draft: "Черновик",
    blocked: "Заблокировано",
    running: "Выполняется",
  };
  return labels[value] ?? value.replaceAll("_", " ");
}

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Дата не указана" : date.toLocaleString("ru-RU");
}

function formatMoney(minor: number, currency: string) {
  return new Intl.NumberFormat("ru-RU", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

async function readJsonResponse<T>(response: Response): Promise<T> {
  const contentType = response.headers.get("content-type")?.toLowerCase() ?? "";
  if (!contentType.includes("application/json")) {
    throw new Error(response.status === 401
      ? "Сессия завершилась. Обновите страницу и войдите снова."
      : "Сервер вернул страницу доступа вместо ответа API. Обновите страницу и повторите.");
  }
  return await response.json() as T;
}

function EmptyState({ children }: { children: React.ReactNode }) {
  return <p className="rounded-xl bg-porcelain px-4 py-3 text-sm leading-6 text-ink/60">{children}</p>;
}


type EconomicsInputs = {
  monthlyRevenue: number;
  variableCosts: number;
  fixedCosts: number;
  marketingCosts: number;
  newCustomers: number;
};

type EconomicsSnapshot = {
  tenantId: string;
  currency: string;
  version: number;
  economics: null | {
    periodStart: string;
    periodEnd: string;
    currency: string;
    monthlyRevenueMinor: number;
    variableCostsMinor: number;
    fixedCostsMinor: number;
    marketingCostsMinor: number;
    newCustomers: number;
    updatedAt: string;
    source: "owner_provided";
  };
};

const emptyEconomics: EconomicsInputs = {
  monthlyRevenue: 0,
  variableCosts: 0,
  fixedCosts: 0,
  marketingCosts: 0,
  newCustomers: 0,
};

function EconomicsPanel() {
  const [inputs, setInputs] = useState<EconomicsInputs>(emptyEconomics);
  const [period, setPeriod] = useState(() => new Date().toISOString().slice(0, 7));
  const [currency, setCurrency] = useState("RUB");
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoaded(false);
    setError(null);
    try {
      const response = await fetch("/api/admin/business-director/economics", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = await response.json() as EconomicsSnapshot | { error?: string };
      if (!response.ok || !("version" in data)) {
        throw new Error(data && "error" in data && data.error === "PROFILE_WRITER_NOT_CONFIGURED"
          ? "Для записи финансовых данных ещё не подготовлена отдельная роль БД."
          : data && "error" in data && data.error === "BUSINESS_PROFILE_NOT_FOUND"
            ? "Профиль бизнеса ещё не создан. Сначала нужно заполнить Business Profile."
            : "Не удалось загрузить финансовый профиль.");
      }
      setCurrency(data.currency);
      setVersion(data.version);
      if (data.economics) {
        setHasSaved(true);
        setPeriod(data.economics.periodStart.slice(0, 7));
        setInputs({
          monthlyRevenue: data.economics.monthlyRevenueMinor / 100,
          variableCosts: data.economics.variableCostsMinor / 100,
          fixedCosts: data.economics.fixedCostsMinor / 100,
          marketingCosts: data.economics.marketingCostsMinor / 100,
          newCustomers: data.economics.newCustomers,
        });
      } else {
        setHasSaved(false);
        setInputs(emptyEconomics);
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось загрузить финансовый профиль.");
    } finally {
      setLoaded(true);
    }
  }

  useEffect(() => { void load(); }, []);

  const revenue = inputs.monthlyRevenue;
  const contribution = revenue - inputs.variableCosts;
  const operatingProfit = contribution - inputs.fixedCosts - inputs.marketingCosts;
  const contributionRate = revenue > 0 ? contribution / revenue : null;
  const operatingMargin = revenue > 0 ? operatingProfit / revenue : null;
  const breakEvenRevenue = contributionRate !== null && contributionRate > 0
    ? (inputs.fixedCosts + inputs.marketingCosts) / contributionRate
    : null;
  const cac = inputs.newCustomers > 0 ? inputs.marketingCosts / inputs.newCustomers : null;
  const money = (value: number) => new Intl.NumberFormat("ru-RU", {
    style: "currency", currency, maximumFractionDigits: 0,
  }).format(value);
  const percent = (value: number | null) => value === null
    ? "—"
    : new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 }).format(value);

  const fields: Array<{ key: keyof EconomicsInputs; label: string; suffix: string }> = [
    { key: "monthlyRevenue", label: "Выручка за период", suffix: currency },
    { key: "variableCosts", label: "Переменные расходы", suffix: currency },
    { key: "fixedCosts", label: "Постоянные расходы", suffix: currency },
    { key: "marketingCosts", label: "Расходы на маркетинг", suffix: currency },
    { key: "newCustomers", label: "Новые клиенты", suffix: "чел." },
  ];

  async function save() {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const [year, month] = period.split("-").map(Number);
      const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
      const today = new Date();
      const todayIso = today.toISOString().slice(0, 10);
      const periodEnd = `${period}-${String(lastDay).padStart(2, "0")}` > todayIso
        ? todayIso
        : `${period}-${String(lastDay).padStart(2, "0")}`;
      const payload = {
        periodStart: `${period}-01`,
        periodEnd,
        monthlyRevenueMinor: Math.round(inputs.monthlyRevenue * 100),
        variableCostsMinor: Math.round(inputs.variableCosts * 100),
        fixedCostsMinor: Math.round(inputs.fixedCosts * 100),
        marketingCostsMinor: Math.round(inputs.marketingCosts * 100),
        newCustomers: Math.round(inputs.newCustomers),
        expectedVersion: version,
      };
      if (Object.values(payload).some(value => typeof value === "number" && (!Number.isSafeInteger(value) || value < 0)) ||
          !Number.isInteger(inputs.newCustomers)) {
        throw new Error("Проверьте суммы и количество клиентов: нужны неотрицательные корректные числа.");
      }
      const response = await fetch("/api/admin/business-director/economics", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json() as EconomicsSnapshot | { error?: string };
      if (!response.ok || !("version" in data)) {
        throw new Error(data && "error" in data && data.error === "VERSION_CONFLICT"
          ? "Профиль изменился в другой вкладке. Обновите данные и повторите сохранение."
          : data && "error" in data && data.error === "PROFILE_WRITER_NOT_CONFIGURED"
            ? "Отдельная роль БД для сохранения ещё не настроена."
            : "Сохранить финансовые показатели не удалось.");
      }
      setVersion(data.version);
      setCurrency(data.currency);
      setHasSaved(true);
      setMessage("Сохранено в Business Profile. Источник данных: владелец бизнеса.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Сохранение не выполнено.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-sage bg-white p-5 shadow-sm">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-serif text-2xl text-pine">Экономика и рентабельность</h2>
          <p className="mt-1 text-sm text-ink/60">Финансовые показатели сохраняются в профиле бизнеса и доступны модулю Discovery.</p>
        </div>
        <span className="w-fit rounded-full bg-sage px-3 py-1 text-xs text-pine">
          {hasSaved ? "Business Profile · данные владельца" : "Ожидает первых данных"}
        </span>
      </div>
      {!loaded && <p className="text-sm text-ink/55">Загружаем финансовый профиль…</p>}
      {error && <p role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">{error}</p>}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
        <label className="block">
          <span className="mb-1.5 block text-xs text-ink/60">Отчётный месяц</span>
          <input type="month" value={period} onChange={event => setPeriod(event.target.value)}
            className="w-full rounded-xl border border-sage bg-porcelain px-3 py-2.5 text-sm text-ink" />
        </label>
        {fields.map(field => (
          <label key={field.key} className="block">
            <span className="mb-1.5 block text-xs leading-5 text-ink/60">{field.label}</span>
            <div className="flex items-center rounded-xl border border-sage bg-porcelain px-3 focus-within:ring-2 focus-within:ring-spruce/30">
              <input
                type="number"
                min="0"
                step={field.key === "newCustomers" ? "1" : "0.01"}
                inputMode="decimal"
                value={inputs[field.key] || ""}
                onChange={event => setInputs(current => ({
                  ...current,
                  [field.key]: Math.max(0, Number(event.target.value) || 0),
                }))}
                className="min-w-0 w-full bg-transparent py-2.5 text-sm text-ink outline-none"
                placeholder="0"
                aria-label={field.label}
              />
              <span className="text-xs text-ink/45">{field.suffix}</span>
            </div>
          </label>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-xl bg-porcelain p-4">
          <p className="text-xs text-ink/55">Операционная прибыль</p>
          <p className={`mt-2 font-serif text-2xl ${operatingProfit >= 0 ? "text-pine" : "text-amber-800"}`}>
            {hasSaved ? money(operatingProfit) : "—"}
          </p>
          <p className="mt-1 text-xs text-ink/45">После расходов и маркетинга</p>
        </article>
        <article className="rounded-xl bg-porcelain p-4">
          <p className="text-xs text-ink/55">Операционная рентабельность</p>
          <p className="mt-2 font-serif text-2xl text-pine">{hasSaved ? percent(operatingMargin) : "—"}</p>
          <p className="mt-1 text-xs text-ink/45">Прибыль / выручка</p>
        </article>
        <article className="rounded-xl bg-porcelain p-4">
          <p className="text-xs text-ink/55">Точка безубыточности</p>
          <p className="mt-2 font-serif text-2xl text-pine">{!hasSaved || breakEvenRevenue === null ? "—" : money(breakEvenRevenue)}</p>
          <p className="mt-1 text-xs text-ink/45">Расчётная выручка за период</p>
        </article>
        <article className="rounded-xl bg-porcelain p-4">
          <p className="text-xs text-ink/55">Стоимость привлечения клиента</p>
          <p className="mt-2 font-serif text-2xl text-pine">{!hasSaved || cac === null ? "—" : money(cac)}</p>
          <p className="mt-1 text-xs text-ink/45">Маркетинг / новые клиенты</p>
        </article>
      </div>
      <div className="flex flex-col gap-3 border-t border-sage pt-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <p className="text-xs leading-5 text-ink/50">
            Хранятся агрегированные цифры владельца. Они не загружаются из бухгалтерии и не содержат пациентских или клиентских записей.
          </p>
          {message && <p role="status" className="text-xs text-pine">{message}</p>}
        </div>
        <button type="button" onClick={() => void save()} disabled={!loaded || saving || version < 1}
          className="w-fit rounded-full bg-pine px-5 py-2.5 text-sm text-white transition hover:bg-spruce disabled:opacity-50">
          {saving ? "Сохраняем…" : "Сохранить в Business Profile"}
        </button>
      </div>
    </section>
  );
}


type DiscoveryReport = {
  generatedAt: string;
  observations: Array<{ id: string; source: string; summary: string; reference?: string }>;
  opportunityRanking: Array<{ opportunityId: string; eligibleForStrategy: boolean; score?: number }>;
  strategyDecision: { decision: string; recommendedCandidateId?: string | null };
  growthChannels: Array<{ id: string; title: string; type: string; confidence: number }>;
  ownerQuestions: string[];
  missingInformation: string[];
  limitations: string[];
};

function DiscoveryPanel() {
  const [apiKey, setApiKey] = useState("");
  const [savingKey, setSavingKey] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [connected, setConnected] = useState(false);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<DiscoveryReport | null>(null);

  async function saveKey() {
    setSavingKey(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/business-director/provider-key", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apiKey }),
      });
      const data = await readJsonResponse<{ status?: string; error?: string; stage?: string; connection?: string; providerName?: string }>(response);
      if (!response.ok || data.status !== "stored") {
        const saveErrors: Record<string, string> = {
          DISCOVERY_VAULT_NOT_CONFIGURED: "Хранилище секретов не настроено в Production.",
          CREDENTIAL_ENCRYPTION_KEY_INVALID: "Ключ шифрования в Production задан неверно: требуется Base64-ключ ровно на 32 байта.",
          CREDENTIAL_WRITER_DATABASE_UNAVAILABLE: "Не удалось подключиться к отдельной базе записи секретов.",
          CREDENTIAL_WRITER_AUTHORIZATION_FAILED: "Отдельная роль хранилища не прошла проверку прав владельца.",
          CREDENTIAL_ENCRYPTION_FAILED: "Не удалось зашифровать ключ. Проверьте конфигурацию AES-256-GCM.",
          CREDENTIAL_ENVELOPE_WRITE_FAILED: "Шифрование прошло, но запись конверта в Neon не удалась.",
          CREDENTIAL_AUDIT_WRITE_FAILED: "Ключ сохранён, но запись аудита не завершилась. Не отправляйте ключ повторно.",
          CREDENTIAL_SAVE_FAILED: "Сохранение прервано. Этап: " + (data.stage ?? "не определён") + ".",
          INTEGRATION_CAPABILITY_MISMATCH: "Регистрация интеграции не прошла проверку возможностей.",
          INTEGRATION_REGISTRATION_FAILED: "Не удалось зарегистрировать интеграцию.",
          OWNER_MEMBERSHIP_REQUIRED: "Не подтверждены права владельца.",
          TENANT_SELECTION_REQUIRED: "Сначала выберите бизнес-профиль.",
        };
        throw new Error(saveErrors[data.error ?? ""] ?? "Сохранение не завершено. Код: " + (data.error ?? "UNKNOWN") + "; этап: " + (data.stage ?? "не определён") + ".");
      }
      setApiKey("");
      setConnected(data.connection === "connected");
      setMessage(data.connection === "connected"
        ? "Ключ зашифрован. Интеграция уже проверена и подключена."
        : `Ключ зашифрован и сохранён для ${data.providerName ?? "выбранного AI-провайдера"}. Теперь проверьте подключение.`);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить ключ.");
    } finally {
      setSavingKey(false);
    }
  }

  async function importVercelKey() {
    setSavingKey(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/business-director/provider-key/import-vercel", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await readJsonResponse<{ status?: string; error?: string; providerName?: string }>(response);
      if (response.ok && data.status === "already_connected") {
        setConnected(true);
        setMessage("GigaChat уже подключён в защищённом хранилище этого бизнеса. Существующий ключ не перезаписывали.");
        return;
      }
      if (!response.ok || data.status !== "stored") {
        const messages: Record<string, string> = {
          VERCEL_GIGACHAT_CREDENTIALS_MISSING: "В Production Vercel не найдены GIGACHAT_CLIENT_ID и GIGACHAT_CLIENT_SECRET.",
          VERCEL_GIGACHAT_CREDENTIALS_INVALID: "Формат существующих GigaChat-данных в Vercel не распознан.",
          CREDENTIAL_VAULT_NOT_CONFIGURED: "Не настроено серверное хранилище секретов.",
          CREDENTIAL_ENCRYPTION_KEY_INVALID: "Ключ шифрования Production имеет неверный формат.",
          OWNER_MEMBERSHIP_REQUIRED: "Не подтверждены права владельца.",
          TENANT_SELECTION_REQUIRED: "Сначала выберите бизнес-профиль.",
        };
        throw new Error(messages[data.error ?? ""] ?? "Не удалось импортировать ключ из Vercel: " + (data.error ?? "UNKNOWN"));
      }
      setMessage("Существующие GigaChat-данные из Vercel зашифрованы и сохранены в хранилище этого бизнеса. Сейчас проверим API.");
      await verifyConnection();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Импорт ключа из Vercel не выполнен.");
    } finally {
      setSavingKey(false);
    }
  }

  async function verifyConnection() {
    setVerifying(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/business-director/provider-key/verify", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await readJsonResponse<{ status?: string; error?: string; providerName?: string; modelCatalogCount?: number; generationPerformed?: boolean }>(response);
      if (!response.ok || data.status !== "connected") {
        const messages: Record<string, string> = {
          GIGACHAT_KEY_FORMAT_INVALID: "Формат Authorization Key не распознан. Нужен полный ключ Sber Studio (Base64 от Client ID:Client Secret), без префикса Basic.",
          GIGACHAT_AUTH_FAILED: "GigaChat отклонил авторизацию. Проверьте, что Authorization Key соответствует проекту и выбран правильный scope.",
          GIGACHAT_OAUTH_INVALID_RESPONSE: "Сервис авторизации GigaChat вернул неожиданный ответ. Повторите проверку позже.",
          GIGACHAT_MODELS_UNAVAILABLE: "OAuth прошёл, но каталог моделей GigaChat сейчас недоступен.",
          GIGACHAT_MODELS_INVALID_RESPONSE: "GigaChat вернул каталог моделей в неожиданном формате.",
          GIGACHAT_MODELS_EMPTY: "GigaChat ответил, но не вернул доступных моделей для этого ключа.",
          DISCOVERY_VAULT_NOT_CONFIGURED: "Хранилище ключей ещё не настроено на сервере.",
          DISCOVERY_INTEGRATION_NOT_CONFIGURED: "Интеграция ещё не зарегистрирована. Сначала сохраните ключ.",
          OWNER_MEMBERSHIP_REQUIRED: "Для текущей учётной записи не подтверждены права владельца.",
          TENANT_SELECTION_REQUIRED: "Не выбран рабочий профиль бизнеса.",
          PROVIDER_VERIFICATION_FAILED: "Внутренняя проверка сервера не прошла. Диагностика записана без сохранения секретов.",
          PROXYAPI_AUTH_FAILED: "ProxyAPI отклонил ключ. Проверьте API-ключ в кабинете ProxyAPI.",
          PROXYAPI_MODELS_UNAVAILABLE: "ProxyAPI принял запрос, но каталог моделей сейчас недоступен.",
          PROXYAPI_MODEL_NOT_AVAILABLE: "Выбранная модель отсутствует в каталоге, доступном этому ключу.",
          PROXYAPI_NETWORK_ERROR: "Не удалось связаться с ProxyAPI. Проверьте сетевое соединение сервера.",
        };
        throw new Error(messages[data.error ?? ""] ?? "Проверка подключения не пройдена.");
      }
      setConnected(true);
      setMessage(`${data.providerName ?? "AI-провайдер"} подключён. Каталог моделей доступен (${data.modelCatalogCount ?? 0}). Генерация не запускалась, расходы на модели не выполнялись.`);
    } catch (reason) {
      setConnected(false);
      setError(reason instanceof Error ? reason.message : "Проверка подключения не выполнена.");
    } finally {
      setVerifying(false);
    }
  }

  async function runDiscovery() {
    setRunning(true);
    setError(null);
    setMessage(null);
    setReport(null);
    try {
      const response = await fetch("/api/admin/business-director/discovery", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await readJsonResponse<{ status?: string; report?: DiscoveryReport; message?: string; error?: string }>(response);
      if (!response.ok) {
        const messages: Record<string, string> = {
          DISCOVERY_NOT_CONFIGURED: "Discovery ещё не настроен: проверьте профиль бизнеса, подключение AI-провайдера и хранилище секретов.",
          DISCOVERY_DEPENDENCY_NOT_CONFIGURED: "Не настроено одно из обязательных подключений Discovery.",
          DISCOVERY_BUDGET_NOT_APPROVED: "Запрос остановлен финансовой политикой. Если лимит не включали, это ошибка конфигурации.",
          BUSINESS_PROFILE_NOT_FOUND: "Сначала необходимо создать Business Profile.",
        };
        throw new Error(messages[data.error ?? ""] ?? "Запуск Discovery не выполнен. Подробности секретов не раскрываются.");
      }
      if (data.status === "no_evidence") {
        setMessage(data.message ?? "Не удалось получить публичные данные; модель и бюджет не использовались.");
      } else if (data.status === "completed" && data.report) {
        setReport(data.report);
        setMessage("Анализ завершён. Рекомендации основаны только на собранных публичных данных и отдельно отмеченных допущениях.");
      } else {
        throw new Error("Сервер вернул неизвестное состояние Discovery.");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Discovery завершился ошибкой.");
    } finally {
      setRunning(false);
    }
  }

  return (
    <section className="space-y-4 rounded-2xl border border-sage bg-white p-5 shadow-sm">
      <div>
        <h2 className="font-serif text-2xl text-pine">Business Discovery</h2>
        <p className="mt-1 text-sm leading-6 text-ink/60">
          Директор самостоятельно исследует публичные страницы бизнеса, сопоставляет наблюдения с целями и экономикой и готовит гипотезы роста.
          На этом этапе нет доступа к пациентам, бронированиям, платежам, рекламным расходам или публикациям.
        </p>
      </div>
      <div className="grid gap-3 md:grid-cols-[1fr_auto]">
        <label className="block">
          <span className="mb-1.5 block text-xs text-ink/60">API-ключ выбранного AI-провайдера</span>
          <input
            type="password"
            autoComplete="new-password"
            value={apiKey}
            onChange={event => setApiKey(event.target.value)}
            placeholder="Ключ из кабинета выбранного провайдера"
            className="w-full rounded-xl border border-sage bg-porcelain px-3 py-2.5 text-sm text-ink"
          />
          <span className="mt-1 block text-xs text-ink/45">Для GigaChat — полный Authorization Key из Sber Studio; для ProxyAPI — API-ключ из кабинета ProxyAPI. Ключ будет зашифрован на сервере и привязан к текущему бизнесу.</span>
          <span className="mt-2 block text-xs text-ink/45">Если GigaChat уже настроен в Production Vercel, можно перенести существующие Client ID и Client Secret автоматически — значения не показываются и не отправляются в браузер.</span>
        </label>
        <button type="button" onClick={() => void saveKey()} disabled={savingKey || apiKey.trim().length < 8}
          className="self-end rounded-full border border-pine px-5 py-2.5 text-sm text-pine transition hover:bg-sage disabled:opacity-50">
          {savingKey ? "Сохраняем…" : "Сохранить ключ"}
        </button>
        <button type="button" onClick={() => void importVercelKey()} disabled={savingKey || verifying}
          className="self-end rounded-full border border-spruce px-5 py-2.5 text-sm text-spruce transition hover:bg-sage disabled:opacity-50">
          {savingKey ? "Импортируем…" : "Импортировать из Vercel"}
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={() => void verifyConnection()} disabled={verifying}
          className="rounded-full border border-pine px-5 py-2.5 text-sm text-pine transition hover:bg-sage disabled:opacity-50">
          {verifying ? "Проверяем…" : connected ? "Проверить ещё раз" : "Проверить подключение"}
        </button>
        <span className={`text-xs ${connected ? "text-pine" : "text-ink/50"}`}>
          {connected ? "AI-провайдер подключён" : "После сохранения ключа требуется проверка авторизации и списка моделей"}
        </span>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-sage pt-4">
        <p className="max-w-2xl text-xs leading-5 text-ink/50">
          Используется выбранная и уже подключённая модель из настроек AI. Денежный лимит необязателен и применяется только если владелец сам его включил.
          Discovery читает публичные страницы сайта и готовит рекомендации; рекламные кампании и сайт не изменяет.
        </p>
        <button type="button" onClick={() => void runDiscovery()} disabled={running}
          className="rounded-full bg-pine px-5 py-2.5 text-sm text-white transition hover:bg-spruce disabled:opacity-50">
          {running ? "Исследуем бизнес…" : "Запустить Discovery"}
        </button>
      </div>
      {message && <p role="status" className="rounded-xl bg-sage px-4 py-3 text-sm text-pine">{message}</p>}
      {error && <p role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">{error}</p>}
      {report && (
        <div className="space-y-4 border-t border-sage pt-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <article className="rounded-xl bg-porcelain p-4"><p className="text-xs text-ink/55">Наблюдения</p><p className="mt-1 font-serif text-2xl text-pine">{report.observations.length}</p></article>
            <article className="rounded-xl bg-porcelain p-4"><p className="text-xs text-ink/55">Возможности</p><p className="mt-1 font-serif text-2xl text-pine">{report.opportunityRanking.length}</p></article>
            <article className="rounded-xl bg-porcelain p-4"><p className="text-xs text-ink/55">Каналы роста</p><p className="mt-1 font-serif text-2xl text-pine">{report.growthChannels.length}</p></article>
          </div>
          <div>
            <h3 className="text-sm font-medium text-pine">Стратегическое решение</h3>
            <p className="mt-1 text-sm text-ink/70">
              {report.strategyDecision.recommendedCandidateId
                ? `Рекомендуемый сценарий: ${report.strategyDecision.recommendedCandidateId}`
                : "Пока нет сценария, который можно рекомендовать на основании имеющихся данных."}
            </p>
          </div>
          {report.opportunityRanking.length > 0 && (
            <div>
              <h3 className="text-sm font-medium text-pine">Найденные возможности</h3>
              <ul className="mt-2 space-y-2">
                {report.opportunityRanking.map(item => (
                  <li key={item.opportunityId} className="rounded-lg border border-sage px-3 py-2 text-sm text-ink">
                    {item.opportunityId} · {item.eligibleForStrategy ? "допущена к оценке стратегии" : "требует проверки"}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {report.ownerQuestions.length > 0 && (
            <div><h3 className="text-sm font-medium text-pine">Вопросы владельцу</h3><ul className="mt-2 list-inside list-disc space-y-1 text-sm text-ink/70">{report.ownerQuestions.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
          )}
          {report.missingInformation.length > 0 && (
            <div><h3 className="text-sm font-medium text-pine">Недостающие данные</h3><ul className="mt-2 list-inside list-disc space-y-1 text-sm text-ink/70">{report.missingInformation.map((item, index) => <li key={index}>{item}</li>)}</ul></div>
          )}
          {report.limitations.length > 0 && <p className="text-xs leading-5 text-ink/50">{report.limitations.join(" ")}</p>}
        </div>
      )}
    </section>
  );
}

export default function BusinessDirectorPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [snapshot, setSnapshot] = useState<OwnerConsoleSnapshot | null>(null);
  const [consoleMessage, setConsoleMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [bootstrapLoading, setBootstrapLoading] = useState(false);
  const [integrationChecks, setIntegrationChecks] = useState<IntegrationCheck[]>([]);
  const [integrationCheckError, setIntegrationCheckError] = useState<string | null>(null);
  const [checkingIntegrations, setCheckingIntegrations] = useState(false);

  async function refresh() {
    setLoading(true);
    setSnapshot(null);
    setConsoleMessage(null);
    try {
      const response = await fetch("/api/admin/business-director/status", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = await response.json() as Status;
      setStatus(data);

      if (response.ok && data.status === "connected" && data.migrations === "applied" && data.tenant === "provisioned") {
        const consoleResponse = await fetch("/api/admin/business-director/overview", {
          cache: "no-store",
          credentials: "same-origin",
        });
        const consoleData = await consoleResponse.json() as OwnerConsoleSnapshot | { error?: string };
        if (consoleResponse.ok && "overview" in consoleData) {
          setSnapshot(consoleData);
        } else {
          const message = "error" in consoleData ? consoleData.error : undefined;
          setConsoleMessage(message === "Owner membership is not active."
            ? "Активное членство владельца ещё не создано."
            : message === "Explicit tenant selection is required."
              ? "Для этой учётной записи требуется выбрать бизнес."
              : "Контур владельца пока не подготовлен. Миграции и bootstrap автоматически не запускаются.");
        }
      } else if (response.ok && data.status === "connected") {
        setConsoleMessage(data.migrations !== "applied"
          ? "База доступна, но миграции AI Business Director ещё не применены."
          : data.tenant === "selection_required"
            ? "Для учётной записи найдено несколько бизнесов. Требуется отдельный выбор tenant."
            : "Миграции применены, но tenant владельца ещё не создан.");
      } else {
        setConsoleMessage(data.code === "RUNTIME_DATABASE_URL_NOT_CONFIGURED"
          ? "Отдельное подключение runtime-роли пока не настроено. Основная DATABASE_URL не используется как запасной вариант."
          : "Проверка соединения не пройдена. Секреты и текст внутренней ошибки не раскрываются.");
      }
    } catch {
      setStatus({
        status: "unavailable",
        code: "STATUS_REQUEST_FAILED",
        migrations: "not_applied",
        tenant: "not_provisioned",
        execution: "disabled",
      });
      setConsoleMessage("Не удалось получить состояние Owner Console.");
    } finally {
      setLoading(false);
    }
  }

  async function checkIntegrations() {
    setCheckingIntegrations(true);
    setIntegrationCheckError(null);
    try {
      const response = await fetch("/api/admin/business-director/integrations/check", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = await response.json() as { checks?: IntegrationCheck[] };
      if (!response.ok || !Array.isArray(data.checks)) {
        throw new Error("Проверка внешних API не выполнена.");
      }

      // GigaChat credentials are stored in the Neon vault, not in the legacy Vercel env.
      // Verify OAuth + model catalog only; never submit a generation request here.
      const gigaResponse = await fetch("/api/admin/business-director/integrations/verify", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: "gigachat" }),
      });
      const gigaData = await gigaResponse.json() as { state?: string; error?: string; detail?: string };
      const gigaCheck: IntegrationCheck = {
        provider: "gigachat",
        state: gigaResponse.ok && gigaData.state === "healthy" ? "healthy" : "failed",
        checkedAt: new Date().toISOString(),
        ...(gigaData.detail ? { safeCode: "neon_vault_verified" } : { safeCode: gigaData.error ?? "verification_failed" }),
      };

      // Bring the already-configured Production Metrika token into Neon once, then verify it there.
      const importResponse = await fetch("/api/admin/business-director/integrations/import-vercel-metrika", {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({}),
      });
      const importData = await importResponse.json() as { status?: string; error?: string };
      let metrikaCheck = data.checks.find(item => item.provider === "yandex_metrika");
      if (importResponse.ok && (importData.status === "stored" || importData.status === "already_connected")) {
        const verifyResponse = await fetch("/api/admin/business-director/integrations/verify", {
          method: "POST", credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: "yandex-metrika" }),
        });
        const verifyData = await verifyResponse.json() as { state?: string; error?: string };
        metrikaCheck = {
          provider: "yandex_metrika",
          state: verifyResponse.ok && verifyData.state === "healthy" ? "healthy" : "failed",
          checkedAt: new Date().toISOString(),
          safeCode: verifyResponse.ok ? "neon_vault_verified" : verifyData.error ?? "verification_failed",
        };
      } else if (importData.error && metrikaCheck?.state !== "healthy") {
        // Preserve the existing, read-only Production env check as a compatibility
        // fallback. A failed one-time vault migration must not turn a working
        // Yandex Metrika connection red or block the dashboard.
        metrikaCheck = {
          provider: "yandex_metrika",
          state: "failed",
          checkedAt: new Date().toISOString(),
          safeCode: importData.error,
        };
      }

      const checks = data.checks.filter(item => item.provider !== "gigachat" && item.provider !== "yandex_metrika");
      checks.push(gigaCheck);
      if (metrikaCheck) checks.push(metrikaCheck);
      setIntegrationChecks(checks);
    } catch {
      setIntegrationCheckError("Не удалось выполнить проверку. Секреты и ответы провайдеров не раскрываются.");
    } finally {
      setCheckingIntegrations(false);
    }
  }

  async function createTenant() {
    if (!window.confirm("Создать единственный tenant AI Business Director для doctorguryanova.ru? Это однократная операция. Продолжить?")) return;
    setBootstrapLoading(true);
    try {
      const response = await fetch("/api/admin/business-director/bootstrap", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
      });
      const responseText = await response.text();
      let result: { status?: string; error?: string; stage?: string; databaseCode?: string } = {};
      try {
        result = JSON.parse(responseText) as typeof result;
      } catch {
        // Middleware and platform errors may return plain text instead of JSON.
      }

      if (response.ok && result.status === "created") {
        await refresh();
        setConsoleMessage("Tenant создан. Теперь удалите временные bootstrap-переменные и отключите bootstrap-роль в Neon.");
      } else if (result.status === "already_initialized") {
        await refresh();
        setConsoleMessage("Tenant уже существует. Нужно отключить временные bootstrap-переменные и роль в Neon.");
      } else if (result.error === "BOOTSTRAP_FAILED") {
        setConsoleMessage(`Ошибка создания tenant: этап ${result.stage ?? "не определён"}, код БД ${result.databaseCode ?? "не получен"} (HTTP ${response.status}).`);
      } else if (result.error === "OWNER_AUTH_REQUIRED" || response.status === 401) {
        setConsoleMessage("Сервер не получил подтверждение Basic Auth для владельца (HTTP 401).");
      } else if (result.error === "REQUEST_ORIGIN_REJECTED" || response.status === 403) {
        setConsoleMessage("Запрос отклонён проверкой Origin/CSRF (HTTP 403).");
      } else if (result.error === "BOOTSTRAP_DISABLED" || response.status === 404) {
        setConsoleMessage("Bootstrap отключён или временная Production-переменная не подхватилась (HTTP 404).");
      } else {
        setConsoleMessage(`Bootstrap не выполнен: ${(result.error ?? responseText.slice(0, 100)) || "пустой ответ"} (HTTP ${response.status}).`);
      }
    } catch {
      setConsoleMessage("Запрос bootstrap не выполнен. Проверьте соединение и состояние панели.");
    } finally {
      setBootstrapLoading(false);
    }
  }

  useEffect(() => {
    void refresh();
    void checkIntegrations();
  }, []);

  const connected = status?.status === "connected";
  const overview = snapshot?.overview;
  const metrics = overview ? [
    { label: "Возможности", value: overview.opportunities.length },
    { label: "Предложения", value: overview.proposals.length },
    { label: "Интеграции", value: overview.integrations.length },
    { label: "Предупреждения", value: overview.alerts.length },
    { label: "Исполнения", value: overview.executions.length },
    { label: "Бюджеты", value: overview.budgets.length },
    { label: "Циклы анализа", value: overview.cycleRuns.length },
    { label: "События аудита", value: overview.auditEvents.length },
  ] : [];

  return (
    <main className="mx-auto max-w-6xl space-y-7 px-5 py-8 sm:px-7 sm:py-10">
      <header className="flex flex-col gap-5 border-b border-sage pb-7 sm:flex-row sm:items-end sm:justify-between">
        <div className="space-y-2">
          <p className="text-sm font-medium text-spruce">AI Business Director</p>
          <h1 className="font-serif text-3xl text-pine sm:text-4xl">Центр управления бизнесом</h1>
          <p className="max-w-2xl text-sm leading-6 text-ink/65">
            Единая панель наблюдения, аналитики и решений. Сейчас директор работает в безопасном режиме чтения.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a href="/admin/business-director/tasks" className="rounded-full border border-pine px-4 py-2 text-sm text-pine transition hover:bg-sage">Задачи и журнал</a>
          <a href="/admin/business-director/integrations" className="rounded-full border border-pine px-4 py-2 text-sm text-pine transition hover:bg-sage">Подключить сервисы</a>
          <span className="rounded-full border border-sage bg-white px-3 py-1.5 text-xs text-pine">Без автодействий</span>
          <span className="rounded-full border border-sage bg-white px-3 py-1.5 text-xs text-pine">Без расходов</span>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="rounded-full bg-pine px-5 py-2.5 text-sm text-white transition hover:bg-spruce disabled:opacity-50"
          >
            {loading ? "Проверяем…" : "Обновить данные"}
          </button>
        </div>
      </header>

      <BusinessDirectorChat />
      <ModelSettingsPanel />
      <BudgetControlsPanel />

      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-2xl border border-sage bg-white p-5 shadow-sm lg:col-span-2">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-serif text-lg text-pine">Состояние ядра</h2>
            <span className={connected
              ? "rounded-full bg-sage px-3 py-1 text-xs text-pine"
              : "rounded-full bg-amber-50 px-3 py-1 text-xs text-amber-800"}>
              {loading ? "Проверяем" : connected ? "База отвечает" : "Ожидает подключения"}
            </span>
          </div>
          <p className="mt-3 text-sm leading-6 text-ink/65">
            {loading
              ? "Проверяем отдельное подключение AI Business Director."
              : consoleMessage ?? (connected
                ? "Соединение доступно. Готовность tenant, RLS и рабочих данных проверяется отдельно."
                : "Рабочее подключение директора пока не подтверждено.")}
          </p>
          <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-sage pt-4 sm:grid-cols-4">
            <div><dt className="text-xs text-ink/50">Окружение</dt><dd className="mt-1 text-sm text-ink">{status?.environment ?? "—"}</dd></div>
            <div><dt className="text-xs text-ink/50">Миграции</dt><dd className="mt-1 text-sm text-ink">{status?.migrations === "applied" ? `Применены (${status.migrationCount ?? 15}/15)` : "Не применялись"}</dd></div>
            <div><dt className="text-xs text-ink/50">Tenant</dt><dd className="mt-1 text-sm text-ink">{status?.tenant === "provisioned" ? "Создан" : status?.tenant === "selection_required" ? "Требуется выбор" : "Не создан"}</dd></div>
            <div><dt className="text-xs text-ink/50">Исполнение</dt><dd className="mt-1 text-sm text-ink">Отключено</dd></div>
          </dl>
          {status?.status === "connected" && status.migrations === "applied"
            && status.tenant === "not_provisioned" && status.bootstrapAvailable && (
              <div className="mt-5 border-t border-sage pt-4">
                <p className="mb-3 text-xs leading-5 text-ink/60">Однократное создание tenant доступно только при включённом временном bootstrap-доступе. После создания временные переменные и роль нужно сразу отключить.</p>
                <button
                  type="button"
                  onClick={() => void createTenant()}
                  disabled={bootstrapLoading || loading}
                  className="rounded-full bg-pine px-5 py-2.5 text-sm text-white transition hover:bg-spruce disabled:opacity-50"
                >
                  {bootstrapLoading ? "Создаём tenant…" : "Создать tenant"}
                </button>
              </div>
            )}
        </article>
        <article className="rounded-2xl border border-sage bg-porcelain p-5">
          <p className="text-xs text-ink/50">Режим работы</p>
          <p className="mt-2 font-serif text-2xl text-pine">Read-only</p>
          <p className="mt-2 text-sm leading-5 text-ink/60">Только проверка и подготовка предложений. Без публикаций и изменений.</p>
        </article>
        <article className="rounded-2xl border border-sage bg-porcelain p-5">
          <p className="text-xs text-ink/50">Последнее обновление</p>
          <p className="mt-2 font-serif text-xl text-pine">{snapshot ? formatDate(snapshot.generatedAt) : "Пока нет снимка"}</p>
          <p className="mt-2 text-sm leading-5 text-ink/60">Время формирования серверного снимка Owner Console.</p>
        </article>
      </section>

      <section className="rounded-2xl border border-sage bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl text-pine">Подключение внешних сервисов</h2>
            <p className="mt-1 text-sm text-ink/60">Добавьте токены Яндекс и Google в защищённом хранилище текущего бизнеса.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <a href="/admin/business-director/integrations#integration-yandex-webmaster" className="rounded-full border border-pine px-4 py-2 text-sm text-pine transition hover:bg-sage">
              Ввести токен Вебмастера
            </a>
            <a href="/admin/business-director/integrations#integration-yandex-metrika" className="rounded-full bg-pine px-4 py-2 text-sm text-white transition hover:bg-spruce">
              Подключить Метрику
            </a>
          </div>
        </div>
      </section>

      <EconomicsPanel />
      <DiscoveryPanel />

      <section className="space-y-4">
        <div>
          <h2 className="font-serif text-2xl text-pine">Источники данных</h2>
          <p className="mt-1 text-sm text-ink/60">Статус показывается только после реальной проверки API или подтверждения подключения в Neon.</p>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {sources.map(source => {
            const provider = source.name === "Яндекс Метрика" ? "yandex-metrika"
              : source.name === "Яндекс Вебмастер" ? "yandex-webmaster"
                : source.name === "Google Search Console" ? "google-search-console"
                  : source.name === "Яндекс Директ" ? "yandex-direct" : null;
            const apiCheck = source.name === "Яндекс Метрика"
              ? integrationChecks.find(item => item.provider === "yandex_metrika") : undefined;
            const saved = provider ? overview?.integrations.find(item => item.provider === provider) : undefined;
            const healthy = apiCheck?.state === "healthy" || saved?.status === "connected";
            const failed = apiCheck?.state === "failed" || saved?.status === "degraded";
            const stateLabel = healthy ? "Подключено" : failed ? "Ошибка проверки" : "Не проверено";
            return (
              <article key={source.name} className="rounded-xl border border-sage bg-white p-4">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-sm font-medium text-pine">{source.name}</h3>
                  <span className={healthy ? "shrink-0 rounded-full bg-sage px-2.5 py-1 text-[11px] text-pine"
                    : failed ? "shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] text-amber-800"
                      : "shrink-0 rounded-full bg-porcelain px-2.5 py-1 text-[11px] text-ink/55"}>{stateLabel}</span>
                </div>
                <p className="mt-2 text-xs leading-5 text-ink/55">{source.detail}</p>
              </article>
            );
          })}
        </div>
      </section>

      <section className="space-y-4 rounded-2xl border border-sage bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="font-serif text-2xl text-pine">Проверка подключений</h2>
            <p className="mt-1 text-sm text-ink/60">
              Только безопасные read-only запросы. AI-провайдер не генерирует текст, Telegram не отправляет сообщения, GitHub ничего не меняет.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void checkIntegrations()}
            disabled={checkingIntegrations}
            className="rounded-full bg-pine px-5 py-2.5 text-sm text-white transition hover:bg-spruce disabled:opacity-50"
          >
            {checkingIntegrations ? "Проверяем API…" : "Проверить ключи и API"}
          </button>
        </div>
        {integrationCheckError && <p className="text-sm text-amber-800">{integrationCheckError}</p>}
        {integrationChecks.length > 0 ? (
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {integrationChecks.map(check => {
              const names: Record<string, string> = {
                gigachat: "GigaChat",
                proxyapi: "ProxyAPI",
                yandex_metrika: "Яндекс Метрика",
                upstash_redis: "Upstash Redis",
                telegram: "Telegram",
                github: "GitHub",
              };
              const states: Record<IntegrationCheck["state"], string> = {
                healthy: "API отвечает",
                missing_configuration: "Нет переменных",
                failed: "Проверка не пройдена",
                not_checked: "Не проверено",
              };
              return (
                <li key={check.provider} className="rounded-xl border border-sage bg-porcelain p-4">
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-sm font-medium text-pine">{names[check.provider] ?? check.provider}</span>
                    <span className={check.state === "healthy"
                      ? "rounded-full bg-sage px-2.5 py-1 text-[11px] text-pine"
                      : "rounded-full bg-amber-50 px-2.5 py-1 text-[11px] text-amber-800"}>
                      {states[check.state]}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-ink/55">
                    {check.latencyMs !== undefined ? `${check.latencyMs} мс` : "Время ответа не измерено"}
                    {check.safeCode ? ` · ${check.safeCode}` : ""}
                  </p>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-ink/55">Проверка ещё не запускалась. Значения секретов не передаются в браузер.</p>
        )}
      </section>

      <section className="space-y-4">
        <div className="flex items-end justify-between gap-3">
          <div>
            <h2 className="font-serif text-2xl text-pine">Рабочая картина</h2>
            <p className="mt-1 text-sm text-ink/60">Сводка по выбранному бизнесу после подтверждения доступа владельца.</p>
          </div>
          {snapshot && <span className="text-xs text-ink/45">Бизнес: {snapshot.tenantId}</span>}
        </div>
        {overview ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {metrics.map(metric => (
              <article key={metric.label} className="rounded-xl border border-sage bg-white p-4">
                <p className="text-xs text-ink/55">{metric.label}</p>
                <p className="mt-2 font-serif text-3xl text-pine">{metric.value}</p>
              </article>
            ))}
          </div>
        ) : (
          <EmptyState>{loading ? "Получаем данные Owner Console…" : consoleMessage ?? "Снимок бизнеса пока недоступен. Данные не подменяются демонстрационными значениями."}</EmptyState>
        )}
      </section>

      <section className="grid gap-5 lg:grid-cols-2">
        <article className="rounded-2xl border border-sage bg-white p-5 shadow-sm">
          <h2 className="font-serif text-xl text-pine">Возможности для роста</h2>
          <p className="mb-4 mt-1 text-xs text-ink/50">Идеи и проблемы, подтверждённые данными.</p>
          {overview?.opportunities.length ? (
            <ul className="space-y-3">
              {overview.opportunities.slice(0, 6).map(item => (
                <li key={item.id} className="flex items-start justify-between gap-3 border-t border-sage pt-3">
                  <span className="text-sm leading-5 text-ink">{item.title}</span>
                  <span className="shrink-0 rounded-full bg-porcelain px-2.5 py-1 text-[11px] text-ink/60">{labelStatus(item.status)}</span>
                </li>
              ))}
            </ul>
          ) : <EmptyState>Пока нет загруженных возможностей. После подключения источников директор сможет фиксировать проблемы и точки роста с указанием доказательств.</EmptyState>}
        </article>

        <article className="rounded-2xl border border-sage bg-white p-5 shadow-sm">
          <h2 className="font-serif text-xl text-pine">Предложения и согласования</h2>
          <p className="mb-4 mt-1 text-xs text-ink/50">Ни одно предложение не исполняется автоматически.</p>
          {overview?.proposals.length ? (
            <ul className="space-y-3">
              {overview.proposals.slice(0, 6).map(item => (
                <li key={item.id} className="flex items-start justify-between gap-3 border-t border-sage pt-3">
                  <span className="text-sm leading-5 text-ink">{item.title}</span>
                  <span className="shrink-0 rounded-full bg-amber-50 px-2.5 py-1 text-[11px] text-amber-800">{labelStatus(item.status)}</span>
                </li>
              ))}
            </ul>
          ) : <EmptyState>Нет предложений, ожидающих рассмотрения. Сначала нужны подтверждённые данные и анализ.</EmptyState>}
        </article>

        <article className="rounded-2xl border border-sage bg-white p-5 shadow-sm">
          <h2 className="font-serif text-xl text-pine">Интеграции</h2>
          <p className="mb-4 mt-1 text-xs text-ink/50">Статус берётся из tenant-scoped реестра интеграций.</p>
          {overview?.integrations.length ? (
            <ul className="space-y-3">
              {overview.integrations.map(item => (
                <li key={item.id} className="flex items-center justify-between gap-3 border-t border-sage pt-3">
                  <span className="text-sm text-ink">{item.provider}</span>
                  <span className="text-xs text-ink/55">{labelStatus(item.status)}</span>
                </li>
              ))}
            </ul>
          ) : <EmptyState>Реестр интеграций пока пуст. Каталог провайдеров не считается подключением.</EmptyState>}
        </article>

        <article className="rounded-2xl border border-sage bg-white p-5 shadow-sm">
          <h2 className="font-serif text-xl text-pine">Бюджеты</h2>
          <p className="mb-4 mt-1 text-xs text-ink/50">Данные показываются только из подтверждённого финансового реестра.</p>
          {overview?.budgets.length ? (
            <ul className="space-y-3">
              {overview.budgets.map(item => (
                <li key={item.id} className="border-t border-sage pt-3">
                  <div className="flex justify-between gap-3 text-sm text-ink">
                    <span>Лимит</span><strong>{formatMoney(item.limitMinor, item.currency)}</strong>
                  </div>
                  <div className="mt-1 flex justify-between gap-3 text-xs text-ink/55">
                    <span>Потрачено: {formatMoney(item.spentMinor, item.currency)}</span>
                    <span>Резерв: {formatMoney(item.committedMinor, item.currency)}</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : <EmptyState>Бюджеты не настроены. Автоматические расходы запрещены независимо от состояния этого блока.</EmptyState>}
        </article>
      </section>

      <section className="grid gap-5 lg:grid-cols-2">
        <article className="rounded-2xl border border-sage bg-white p-5 shadow-sm">
          <h2 className="font-serif text-xl text-pine">Предупреждения</h2>
          {overview?.alerts.length ? (
            <ul className="mt-4 space-y-3">
              {overview.alerts.slice(0, 8).map(item => (
                <li key={item.id} className="border-t border-sage pt-3">
                  <p className="text-sm text-ink">{item.title}</p>
                  <p className="mt-1 text-xs text-ink/50">Важность: {labelStatus(item.severity)}</p>
                </li>
              ))}
            </ul>
          ) : <div className="mt-4"><EmptyState>{overview ? "Активных предупреждений в снимке нет." : "Предупреждения появятся после подключения Owner Console."}</EmptyState></div>}
        </article>
        <article className="rounded-2xl border border-sage bg-white p-5 shadow-sm">
          <h2 className="font-serif text-xl text-pine">Циклы анализа</h2>
          {overview?.cycleRuns.length ? (
            <ul className="mt-4 space-y-3">
              {overview.cycleRuns.slice(0, 6).map(item => (
                <li key={item.id} className="flex items-center justify-between gap-3 border-t border-sage pt-3">
                  <span className="text-xs text-ink/55">{formatDate(item.generatedAt)}</span>
                  <span className="text-sm text-ink">{labelStatus(item.state)}</span>
                </li>
              ))}
            </ul>
          ) : <div className="mt-4"><EmptyState>Циклы ещё не запускались. Планировщик и worker не подключены к Production.</EmptyState></div>}
        </article>
      </section>

      <section className="rounded-2xl border border-sage bg-white p-5 shadow-sm">
        <h2 className="font-serif text-xl text-pine">Журнал действий</h2>
        <p className="mt-1 text-xs text-ink/50">Только безопасные сводные события. Секреты и чувствительные данные не должны попадать в журнал.</p>
        {overview?.auditEvents.length ? (
          <ul className="mt-4 space-y-3">
            {overview.auditEvents.slice(0, 10).map(item => (
              <li key={item.id} className="flex flex-col gap-1 border-t border-sage pt-3 sm:flex-row sm:items-center sm:justify-between">
                <span className="text-sm text-ink">{labelStatus(item.eventType)}</span>
                <time className="text-xs text-ink/50">{formatDate(item.occurredAt)}</time>
              </li>
            ))}
          </ul>
        ) : <div className="mt-4"><EmptyState>Событий пока нет. Журнал не заполняется искусственными записями.</EmptyState></div>}
      </section>

      <section className="rounded-2xl border border-sage/70 bg-porcelain p-6">
        <h2 className="font-serif text-xl text-pine">Что требуется до подключения рабочих данных</h2>
        <ol className="mt-4 list-inside list-decimal space-y-2 text-sm leading-6 text-ink/70">
          <li>Подтвердить точную базу и резервную копию с проверкой восстановления.</li>
          <li>Подготовить отдельные migration и runtime роли; runtime не должен владеть таблицами или иметь BYPASSRLS.</li>
          <li>Согласовать схему и права, затем отдельно проверить миграции и tenant RLS в изолированной среде.</li>
          <li>Подготовить tenant и членство владельца только серверным процессом после прохождения проверок.</li>
          <li>Подключать аналитические источники по одному, начиная с минимальных read-only scopes.</li>
        </ol>
        <p className="mt-4 text-xs leading-5 text-ink/50">
          До прохождения этих шагов миграции, bootstrap, фоновые задания и исполнение действий остаются отключёнными.
          Медицинские и пациентские данные, бронирования и платежи не входят в контур директора.
        </p>
      </section>
    </main>
  );
}
