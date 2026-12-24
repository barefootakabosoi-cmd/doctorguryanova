"use client";

import { useEffect, useState } from "react";

type Status = {
  status: "connected" | "unavailable";
  database?: string;
  code?: string;
  environment?: string;
  migrations: "not_applied";
  tenant: "not_provisioned";
  execution: "disabled";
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

export default function BusinessDirectorPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [snapshot, setSnapshot] = useState<OwnerConsoleSnapshot | null>(null);
  const [consoleMessage, setConsoleMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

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

      if (response.ok && data.status === "connected") {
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

  useEffect(() => {
    void refresh();
  }, []);

  const connected = status?.status === "connected";

  return (
    <main className="mx-auto max-w-4xl space-y-8 px-5 py-10">
      <header className="space-y-2">
        <p className="text-sm text-spruce">AI Business Director</p>
        <h1 className="font-serif text-3xl text-pine">Центр управления бизнесом</h1>
        <p className="max-w-2xl text-sm leading-6 text-ink/65">
          Read-only контур владельца. Директор читает только собственные рабочие данные,
          не получает доступ к пациентским данным и не выполняет действий от имени бизнеса.
        </p>
      </header>

      <section className="rounded-2xl border border-sage bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif text-xl text-pine">Подключение PostgreSQL</h2>
          <span className={connected ? "rounded-full bg-sage px-3 py-1 text-xs text-pine" : "rounded-full bg-amber-50 px-3 py-1 text-xs text-amber-800"}>
            {loading ? "Проверяем…" : connected ? "Доступна" : "Не подтверждено"}
          </span>
        </div>

        <p className="mt-3 text-sm text-ink/70">
          {loading
            ? "Выполняется безопасный запрос SELECT 1."
            : connected
              ? "Neon отвечает на запросы приложения. Это подтверждает сетевое подключение, но не готовность Production-контура."
              : status?.code === "RUNTIME_DATABASE_URL_NOT_CONFIGURED"
                ? "В окружении деплоя не найдена строка подключения."
                : "Не удалось выполнить проверочный запрос. Секреты и текст ошибки не раскрываются."}
        </p>

        <dl className="mt-6 grid gap-4 border-t border-sage pt-5 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-ink/50">Окружение</dt>
            <dd className="mt-1 text-sm text-ink">{status?.environment ?? "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink/50">Миграции</dt>
            <dd className="mt-1 text-sm text-ink">Не применялись</dd>
          </div>
          <div>
            <dt className="text-xs text-ink/50">Исполнение действий</dt>
            <dd className="mt-1 text-sm text-ink">Отключено</dd>
          </div>
        </dl>

        <button
          type="button"
          onClick={() => void refresh()}
          disabled={loading}
          className="mt-6 rounded-full bg-pine px-5 py-2.5 text-sm text-white transition hover:bg-spruce disabled:opacity-50"
        >
          Проверить снова
        </button>
      </section>

      <section className="rounded-2xl border border-sage bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-serif text-xl text-pine">Состояние бизнеса</h2>
          <span className="rounded-full bg-sage px-3 py-1 text-xs text-pine">Только чтение</span>
        </div>
        {snapshot ? (
          <>
            <p className="mt-2 text-xs text-ink/50">Tenant: {snapshot.tenantId} · Снимок: {new Date(snapshot.generatedAt).toLocaleString("ru-RU")}</p>
            <dl className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[
                ["Возможности", snapshot.overview.opportunities.length],
                ["Предложения", snapshot.overview.proposals.length],
                ["Интеграции", snapshot.overview.integrations.length],
                ["Предупреждения", snapshot.overview.alerts.length],
                ["Исполнения", snapshot.overview.executions.length],
                ["Бюджеты", snapshot.overview.budgets.length],
                ["Циклы", snapshot.overview.cycleRuns.length],
                ["События аудита", snapshot.overview.auditEvents.length],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-ink/50">{label}</dt>
                  <dd className="mt-1 text-2xl font-semibold text-pine">{value}</dd>
                </div>
              ))}
            </dl>
            {snapshot.overview.opportunities.length > 0 && (
              <div className="mt-6 border-t border-sage pt-4">
                <h3 className="text-sm font-medium text-pine">Последние возможности для роста</h3>
                <ul className="mt-3 space-y-2 text-sm text-ink/70">
                  {snapshot.overview.opportunities.slice(0, 5).map(item => (
                    <li key={item.id} className="flex items-center justify-between gap-3">
                      <span>{item.title}</span>
                      <span className="shrink-0 text-xs text-ink/50">{item.status}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <p className="mt-3 text-sm leading-6 text-ink/65">
            {consoleMessage ?? (loading ? "Проверяем членство владельца и доступность его tenant…" : "Данные Owner Console пока недоступны.")}
          </p>
        )}
        <p className="mt-5 border-t border-sage pt-4 text-xs leading-5 text-ink/50">
          Все изменения, расходы, публикации, бронирования и платежи остаются отключёнными.
          Для чтения необходимы подтверждённая личность владельца и активное членство в бизнесе.
        </p>
      </section>

      <section className="rounded-2xl border border-sage/70 bg-porcelain p-6">
        <h2 className="font-serif text-lg text-pine">Подготовка Production</h2>
        <ol className="mt-4 list-inside list-decimal space-y-2 text-sm leading-6 text-ink/70">
          <li>Подтвердить точную базу и сделать резервную копию с проверкой восстановления.</li>
          <li>Подготовить отдельные migration и runtime роли; runtime не должен быть владельцем таблиц или иметь BYPASSRLS.</li>
          <li>Применить миграции и проверить членство владельца, RLS и изоляцию tenant.</li>
          <li>Провести bootstrap tenant и владельца только серверным процессом после проверки базы.</li>
          <li>Включить read-only пилот только после отдельного подтверждения всех Production gates.</li>
        </ol>
        <p className="mt-4 text-xs leading-5 text-ink/50">
          Подключение базы само по себе не означает готовность Production. До прохождения проверок
          миграции не запускаются, фоновые задания и исполнение действий остаются отключёнными.
          Медицинские и пациентские данные в контур директора не передаются.
        </p>
      </section>
    </main>
  );
}
