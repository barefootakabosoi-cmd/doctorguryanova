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

export default function BusinessDirectorPage() {
  const [status, setStatus] = useState<Status | null>(null);
  const [loading, setLoading] = useState(true);

  async function refresh() {
    setLoading(true);
    try {
      const response = await fetch("/api/admin/business-director/status", {
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = await response.json() as Status;
      setStatus(data);
    } catch {
      setStatus({
        status: "unavailable",
        code: "STATUS_REQUEST_FAILED",
        migrations: "not_applied",
        tenant: "not_provisioned",
        execution: "disabled",
      });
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
          Первый технический этап подключения. Сейчас проверяется только доступность базы данных.
          Никакие данные сайта или пациентов не читаются и не изменяются.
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
              : status?.code === "DATABASE_URL_NOT_CONFIGURED"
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

      <section className="rounded-2xl border border-sage/70 bg-porcelain p-6">
        <h2 className="font-serif text-lg text-pine">Подготовка Production</h2>
        <ol className="mt-4 list-inside list-decimal space-y-2 text-sm leading-6 text-ink/70">
          <li>Подтвердить точную базу и сделать резервную копию с проверкой восстановления.</li>
          <li>Подготовить отдельные migration и runtime роли; runtime не должен быть владельцем таблиц или иметь BYPASSRLS.</li>
          <li>Подключить реальный PostgreSQL pool и доверенную серверную проверку членства владельца.</li>
          <li>Провести bootstrap tenant и владельца только серверным процессом.</li>
          <li>Применить миграции по одной, проверить RLS и только затем включить read-only пилот.</li>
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
