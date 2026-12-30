"use client";

import { useEffect, useState } from "react";

type Provider = "yandex-webmaster" | "google-search-console" | "yandex-metrika" | "yandex-direct" | "proxyapi";

type FormState = {
  accessToken: string;
  clientId: string;
  clientSecret: string;
  refreshToken: string;
};

const empty: FormState = { accessToken: "", clientId: "", clientSecret: "", refreshToken: "" };

const providers: Array<{
  id: Provider;
  title: string;
  description: string;
  kind: "token" | "google";
  fields: Array<{ key: keyof FormState; label: string; hint: string; type?: "text" | "password" }>;
}> = [
  {
    id: "yandex-webmaster",
    title: "Яндекс Вебмастер",
    description: "OAuth-токен для чтения подтверждённых площадок, индексации и поисковых запросов.",
    kind: "token",
    fields: [{ key: "accessToken", label: "OAuth-токен", hint: "Токен из приложения Яндекса", type: "password" }],
  },
  {
    id: "google-search-console",
    title: "Google Search Console",
    description: "Данные Search Analytics для свойства https://doctorguryanova.ru/. Нужен доступ только на чтение.",
    kind: "google",
    fields: [
      { key: "clientId", label: "OAuth Client ID", hint: "Идентификатор OAuth-клиента", type: "text" },
      { key: "clientSecret", label: "OAuth Client Secret", hint: "Секрет OAuth-клиента", type: "password" },
      { key: "refreshToken", label: "Refresh Token", hint: "Refresh Token с доступом к Search Console (только чтение)", type: "password" },
    ],
  },
  {
    id: "yandex-metrika",
    title: "Яндекс Метрика",
    description: "Токен для чтения счётчиков и статистики. Проверка найдёт счётчик, привязанный к doctorguryanova.ru.",
    kind: "token",
    fields: [{ key: "accessToken", label: "OAuth-токен", hint: "Токен с правами чтения Метрики", type: "password" }],
  },
  {
    id: "proxyapi",
    title: "ProxyAPI — резервный AI-провайдер",
    description: "OpenAI-compatible API. Ключ хранится только в зашифрованном хранилище бизнеса; проверка получает каталог моделей и не запускает генерацию.",
    kind: "token",
    fields: [{ key: "accessToken", label: "API key", hint: "Ключ ProxyAPI", type: "password" }],
  },
  {
    id: "yandex-direct",
    title: "Яндекс Директ",
    description: "Подключение только для чтения статистики. Управление кампаниями, ставками и бюджетами не включается.",
    kind: "token",
    fields: [{ key: "accessToken", label: "OAuth-токен", hint: "Токен API Яндекс Директа", type: "password" }],
  },
];

function CredentialCard({ provider }: { provider: typeof providers[number] }) {
  const [form, setForm] = useState<FormState>(empty);
  const [saving, setSaving] = useState(false);
  const [importingVercel, setImportingVercel] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verified, setVerified] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/admin/business-director/integrations/status", {
      credentials: "same-origin",
      cache: "no-store",
    }).then(async response => {
      if (!response.ok) return null;
      return await response.json() as {
        connections?: Array<{ provider: string; status: string }>;
      };
    }).then(data => {
      if (cancelled || !data) return;
      const saved = data.connections?.find(item => item.provider === provider.id);
      setVerified(saved?.status === "connected");
    }).catch(() => {
      if (!cancelled) setVerified(false);
    });
    return () => { cancelled = true; };
  }, [provider.id]);

  async function save() {
    setSaving(true);
    setVerified(false);
    setMessage(null);
    setError(null);
    const credentials = provider.kind === "google"
      ? { clientId: form.clientId.trim(), clientSecret: form.clientSecret, refreshToken: form.refreshToken }
      : { accessToken: form.accessToken.trim() };
    try {
      const response = await fetch("/api/admin/business-director/integrations/credentials", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: provider.id, credentials }),
      });
      const data = await response.json() as { status?: string; error?: string };
      if (!response.ok || data.status !== "stored") {
        const messages: Record<string, string> = {
          UNAUTHORIZED: "Сессия завершилась. Войдите в кабинет заново.",
          OWNER_MEMBERSHIP_REQUIRED: "Для этой учётной записи не подтверждены права владельца.",
          TENANT_SELECTION_REQUIRED: "Не выбран профиль бизнеса.",
          CREDENTIAL_VAULT_NOT_CONFIGURED: "Серверное хранилище секретов не настроено.",
          CREDENTIAL_ENCRYPTION_KEY_INVALID: "Серверный ключ шифрования имеет неверный формат.",
          INVALID_OAUTH_CREDENTIALS: "Заполните все три поля Google OAuth.",
          INVALID_ACCESS_TOKEN: "Введите непустой OAuth-токен.",
        };
        throw new Error(messages[data.error ?? ""] ?? "Не удалось сохранить подключение.");
      }
      setForm(empty);
      setMessage("Данные зашифрованы и сохранены в хранилище этого бизнеса. Следующий шаг — проверить доступ к API.");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Не удалось сохранить данные.");
    } finally {
      setSaving(false);
    }
  }

  async function importVercelMetrika() {
    setImportingVercel(true);
    setVerified(false);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/admin/business-director/integrations/import-vercel-metrika", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = await response.json() as { status?: string; error?: string };
      if (response.ok && data.status === "already_connected") {
        setVerified(true);
        setMessage("Метрика уже подключена в защищённом хранилище этого бизнеса. Существующий токен не перезаписывали.");
        return;
      }
      if (!response.ok || data.status !== "stored") {
        const messages: Record<string, string> = {
          VERCEL_METRIKA_TOKEN_MISSING: "В Production Vercel не найден YANDEX_METRIKA_TOKEN.",
          VERCEL_METRIKA_TOKEN_INVALID: "Формат токена Метрики в Vercel не распознан.",
          CREDENTIAL_VAULT_NOT_CONFIGURED: "Серверное хранилище секретов не настроено.",
          OWNER_MEMBERSHIP_REQUIRED: "Для этой учётной записи не подтверждены права владельца.",
          TENANT_SELECTION_REQUIRED: "Не выбран профиль бизнеса.",
        };
        throw new Error(messages[data.error ?? ""] ?? "Не удалось перенести токен Метрики из Vercel.");
      }
      setMessage("Токен Метрики перенесён из Vercel в зашифрованное хранилище бизнеса. Проверяем доступ к счётчику…");
      await verify();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Импорт токена Метрики не выполнен.");
    } finally {
      setImportingVercel(false);
    }
  }

  async function verify() {
    setVerifying(true);
    setMessage(null);
    setError(null);
    try {
      const response = await fetch("/api/admin/business-director/integrations/verify", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: provider.id }),
      });
      const data = await response.json() as { state?: string; detail?: string; error?: string };
      if (!response.ok || data.state !== "healthy") {
        const messages: Record<string, string> = {
          INTEGRATION_NOT_REGISTERED: "Сначала сохраните данные доступа.",
          CREDENTIALS_NOT_AVAILABLE: "Секреты ещё не сохранены. Сначала заполните форму.",
          google_property_not_found: "Google OAuth прошёл, но свойство doctorguryanova.ru не найдено в Search Console.",
          yandex_site_not_found: "Токен принят, но подтверждённая площадка doctorguryanova.ru не найдена.",
          metrika_site_counter_not_found: "Токен работает, но счётчик сайта doctorguryanova.ru не найден в этом аккаунте Метрики.",
        };
        throw new Error(messages[data.error ?? ""] ?? "Сервис не подтвердил доступ. Проверьте токен и его права.");
      }
      setVerified(true);
      setMessage(data.detail ?? "Подключение проверено.");
    } catch (reason) {
      setVerified(false);
      setError(reason instanceof Error ? reason.message : "Проверка подключения не выполнена.");
    } finally {
      setVerifying(false);
    }
  }

  const ready = provider.fields.every(field => form[field.key].trim().length > 0);

  return (
    <section className="rounded-2xl border border-sage bg-white p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-serif text-xl text-pine">{provider.title}</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-ink/60">{provider.description}</p>
        </div>
        <span className={verified ? "rounded-full bg-sage px-3 py-1 text-xs text-pine" : "rounded-full bg-porcelain px-3 py-1 text-xs text-ink/55"}>{verified ? "API отвечает" : provider.id === "yandex-metrika" ? "Основная из Vercel" : "Не проверено"}</span>
      </div>
      {provider.id === "yandex-metrika" ? (
        <div className="mt-4 rounded-xl bg-porcelain p-4">
          <p className="text-sm leading-6 text-ink/70">
            Основная Яндекс.Метрика берётся из уже настроенных переменных Vercel. Повторно вводить токен для текущего счётчика не нужно.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <button type="button" onClick={() => void importVercelMetrika()} disabled={importingVercel || verifying || saving}
              className="rounded-full border border-pine px-4 py-2 text-sm text-pine transition hover:bg-sage disabled:opacity-50">
              {importingVercel ? "Переносим…" : "Перенести токен из Vercel в хранилище"}
            </button>
            <span className="text-xs text-ink/50">Значение не показывается и не попадает в браузер.</span>
          </div>
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-medium text-spruce">Дополнительное подключение Метрики (необязательно)</summary>
            <div className="mt-3 grid gap-3">{provider.fields.map(field => (
          <label key={field.key} className="block">
            <span className="mb-1.5 block text-xs font-medium text-ink/70">{field.label}</span>
            <input
              type={field.type ?? "password"}
              autoComplete="off"
              spellCheck={false}
              value={form[field.key]}
              onChange={event => setForm(current => ({ ...current, [field.key]: event.target.value }))}
              placeholder={field.hint}
              className="w-full rounded-xl border border-sage bg-porcelain px-3 py-2.5 text-sm text-ink outline-none focus:border-spruce"
            />
          </label>
        ))}</div>
          </details>
        </div>
      ) : (
        <div className={provider.kind === "google" ? "mt-4 grid gap-3 md:grid-cols-2" : "mt-4 grid gap-3"}>
          {provider.fields.map(field => (
          <label key={field.key} className="block">
            <span className="mb-1.5 block text-xs font-medium text-ink/70">{field.label}</span>
            <input
              type={field.type ?? "password"}
              autoComplete="off"
              spellCheck={false}
              value={form[field.key]}
              onChange={event => setForm(current => ({ ...current, [field.key]: event.target.value }))}
              placeholder={field.hint}
              className="w-full rounded-xl border border-sage bg-porcelain px-3 py-2.5 text-sm text-ink outline-none focus:border-spruce"
            />
          </label>
        ))}
        </div>
      )}
      {provider.id !== "yandex-metrika" || ready || verified ? <div className="mt-4 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void save()}
          disabled={!ready || saving}
          className="rounded-full bg-pine px-5 py-2.5 text-sm text-white transition hover:bg-spruce disabled:cursor-not-allowed disabled:opacity-45"
        >
          {saving ? "Сохраняем…" : "Сохранить данные доступа"}
        </button>
        <button
          type="button"
          onClick={() => void verify()}
          disabled={verifying || saving}
          className="rounded-full border border-pine px-5 py-2.5 text-sm text-pine transition hover:bg-sage disabled:cursor-not-allowed disabled:opacity-45"
        >
          {verifying ? "Проверяем…" : "Проверить подключение"}
        </button>
        <span className="text-xs text-ink/45">Секреты не возвращаются в браузер и не записываются в журнал.</span>
      </div> : <p className="mt-3 text-xs text-ink/50">Дополнительный токен не требуется для работы основного счётчика.</p>}
      {message && <p role="status" className="mt-3 rounded-xl bg-sage px-3 py-2 text-sm text-pine">{message}</p>}
      {error && <p role="alert" className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">{error}</p>}
    </section>
  );
}

export default function BusinessDirectorIntegrationsPage() {
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-8">
      <div>
        <a href="/admin/business-director" className="text-sm text-spruce hover:underline">← В AI Business Director</a>
        <h1 className="mt-3 font-serif text-3xl text-pine">Подключение сервисов</h1>
        <p className="mt-2 max-w-3xl text-sm leading-6 text-ink/60">
          Введите токены и OAuth-данные здесь. Они шифруются на сервере и сохраняются в Neon отдельно для текущего бизнеса.
          В Vercel переменные для пользовательских токенов добавлять не нужно.
        </p>
      </div>
      <div className="rounded-xl border border-sage bg-porcelain p-4 text-sm leading-6 text-ink/65">
        Сейчас подключение сохраняет учётные данные, но не запускает сбор данных и не меняет рекламные кампании.
        Проверка API выполняется отдельно; Директ остаётся строго в режиме чтения.
      </div>
      {providers.map(provider => <CredentialCard key={provider.id} provider={provider} />)}
    </main>
  );
}
