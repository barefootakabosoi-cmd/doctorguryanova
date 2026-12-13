"use client";

import { useState, useEffect, useCallback } from "react";
import type { GeoData, GeoCheck } from "@/lib/marketing/types";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const PROVIDER_LABELS: Record<string, string> = {
  chatgpt: "ChatGPT",
  gemini: "Google Gemini",
  perplexity: "Perplexity",
  "google-ai": "Google AI (SGE)",
  alice: "Алиса",
  other: "Другое",
};

const PROVIDER_COLORS: Record<string, string> = {
  chatgpt: "bg-emerald-100 text-emerald-800",
  gemini: "bg-blue-100 text-blue-800",
  perplexity: "bg-orange-100 text-orange-800",
  "google-ai": "bg-purple-100 text-purple-800",
  alice: "bg-yellow-100 text-yellow-800",
  other: "bg-gray-100 text-gray-800",
};

const ACCURACY_LABELS: Record<string, string> = {
  correct: "Верно",
  partial: "Частично",
  incorrect: "Неверно",
  "not-mentioned": "Не упомянут",
};

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleString("ru-RU", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function pct(value: number | null): string {
  if (value === null) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

// ---------------------------------------------------------------------------
// Состояние формы
// ---------------------------------------------------------------------------
interface FormState {
  provider: string;
  query: string;
  checkedAt: string;
  siteMentioned: boolean;
  doctorMentioned: boolean;
  siteLinked: boolean;
  sourceUrls: string;
  competingSources: string;
  accuracy: string;
  notes: string;
}

const EMPTY_FORM: FormState = {
  provider: "chatgpt",
  query: "",
  checkedAt: new Date().toISOString().slice(0, 16),
  siteMentioned: false,
  doctorMentioned: false,
  siteLinked: false,
  sourceUrls: "",
  competingSources: "",
  accuracy: "not-mentioned",
  notes: "",
};

// ---------------------------------------------------------------------------
// Компонент
// ---------------------------------------------------------------------------
export default function GeoAdminPage() {
  const [geoData, setGeoData] = useState<GeoData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState("");
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [filterProvider, setFilterProvider] = useState("");
  const [filterQuery, setFilterQuery] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);

  const loadGeoData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const res = await fetch("/api/marketing/geo");
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      const data: GeoData = await res.json();
      setGeoData(data);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Ошибка загрузки");
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    loadGeoData();
  }, [loadGeoData]);

  // Валидация формы на клиенте
  const validateForm = (): string[] => {
    const errs: string[] = [];
    if (!form.query.trim()) errs.push("Введите поисковый запрос");
    if (form.query.length > 500) errs.push("Запрос слишком длинный (макс. 500 символов)");
    if (!form.checkedAt) errs.push("Укажите дату проверки");
    if (form.sourceUrls) {
      const urls = form.sourceUrls.split("\n").map((s) => s.trim()).filter(Boolean);
      for (const url of urls) {
        if (!/^https:\/\//.test(url)) errs.push(`URL должен начинаться с https://: ${url}`);
        if (url.length > 2048) errs.push(`URL слишком длинный: ${url}`);
      }
      if (urls.length > 20) errs.push("Максимум 20 source URLs");
    }
    if (form.competingSources) {
      const comps = form.competingSources.split("\n").map((s) => s.trim()).filter(Boolean);
      for (const c of comps) {
        if (c.length > 200) errs.push(`Название конкурента слишком длинное: ${c}`);
      }
      if (comps.length > 20) errs.push("Максимум 20 конкурентов");
    }
    if (form.notes.length > 2000) errs.push("Заметки слишком длинные (макс. 2000 символов)");
    return errs;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const errs = validateForm();
    setValidationErrors(errs);
    if (errs.length > 0) return;

    setSaving(true);
    setError("");
    setSuccess("");

    const sourceUrls = form.sourceUrls
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    const competingSources = form.competingSources
      .split("\n")
      .map((s) => s.trim())
      .filter(Boolean);

    const body = {
      provider: form.provider,
      query: form.query.trim(),
      checkedAt: new Date(form.checkedAt).toISOString(),
      siteMentioned: form.siteMentioned,
      doctorMentioned: form.doctorMentioned,
      siteLinked: form.siteLinked,
      sourceUrls,
      competingSources,
      accuracy: form.accuracy,
      notes: form.notes.trim() || undefined,
    };

    try {
      const res = await fetch("/api/marketing/geo/checks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      setSuccess("✓ Проверка сохранена");
      setForm(EMPTY_FORM);
      setShowForm(false);
      setValidationErrors([]);
      await loadGeoData();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : "Ошибка сохранения");
    }
    setSaving(false);
  };

  // Фильтрация
  const filteredChecks = (geoData?.checks ?? []).filter((c) => {
    if (filterProvider && c.provider !== filterProvider) return false;
    if (filterQuery && !c.query.toLowerCase().includes(filterQuery.toLowerCase())) return false;
    return true;
  });

  // -----------------------------------------------------------------------
  // Рендер
  // -----------------------------------------------------------------------
  if (loading) {
    return (
      <main className="max-w-6xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-bold mb-6">GEO-мониторинг</h1>
        <div className="text-charcoal/60">Загрузка...</div>
      </main>
    );
  }

  if (error && !geoData) {
    return (
      <main className="max-w-6xl mx-auto px-4 py-8">
        <h1 className="text-2xl font-bold mb-6">GEO-мониторинг</h1>
        <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded mb-4">
          {error}
          <button onClick={loadGeoData} className="ml-4 underline">Повторить</button>
        </div>
      </main>
    );
  }

  const summary = geoData?.summary;

  return (
    <main className="max-w-6xl mx-auto px-4 py-8">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold">GEO-мониторинг</h1>
        <button
          onClick={() => { setShowForm(!showForm); setValidationErrors([]); }}
          className="bg-charcoal text-cream px-4 py-2 rounded font-medium hover:opacity-80"
        >
          {showForm ? "Отменить" : "+ Новая проверка"}
        </button>
      </div>

      {/* Честное объяснение */}
      <div className="bg-amber-50 border border-amber-200 text-amber-800 p-4 rounded mb-6 text-sm">
        <strong>Как работает GEO-мониторинг:</strong> ChatGPT, Google Gemini, Perplexity, Google AI (SGE) и Алиса
        не предоставляют публичных API для программной проверки упоминаний сайта. Все данные вносятся администратором
        вручную на основе реальных запросов. Статистика отражает долю упоминаний в выборке проверок, а не в общем
        объёме AI-поиска.
      </div>

      {/* Сообщения */}
      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 p-4 rounded mb-4">{error}</div>
      )}
      {success && (
        <div className="bg-emerald-50 border border-emerald-200 text-emerald-700 p-4 rounded mb-4">{success}</div>
      )}

      {/* Сводка */}
      {summary && (
        <div className="grid grid-cols-2 md:grid-cols-5 gap-4 mb-6">
          <StatCard label="Проверок" value={summary.checks} />
          <StatCard label="Уникальных запросов" value={summary.queries} />
          <StatCard label="Упоминаемость сайта" value={pct(summary.siteMentionRate)} />
          <StatCard label="Наличие ссылки" value={pct(summary.siteLinkRate)} />
          <StatCard label="Страниц-источников" value={summary.sourcePages} />
        </div>
      )}

      {summary?.lastCheckedAt && (
        <p className="text-xs text-charcoal/40 mb-4">
          Последняя проверка: {formatDate(summary.lastCheckedAt)}
        </p>
      )}

      {/* Форма ручной проверки */}
      {showForm && (
        <form onSubmit={handleSubmit} className="bg-white border rounded-lg p-6 mb-6 space-y-4">
          <h2 className="text-lg font-bold">Ручная GEO-проверка</h2>

          {validationErrors.length > 0 && (
            <div className="bg-red-50 border border-red-200 text-red-700 p-3 rounded text-sm">
              {validationErrors.map((e, i) => <div key={i}>{e}</div>)}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1">AI-провайдер *</label>
              <select
                value={form.provider}
                onChange={(e) => setForm({ ...form, provider: e.target.value })}
                className="w-full border rounded p-2 text-sm"
              >
                <option value="chatgpt">ChatGPT</option>
                <option value="gemini">Google Gemini</option>
                <option value="perplexity">Perplexity</option>
                <option value="google-ai">Google AI (SGE)</option>
                <option value="alice">Алиса</option>
                <option value="other">Другое</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Дата проверки *</label>
              <input
                type="datetime-local"
                value={form.checkedAt}
                onChange={(e) => setForm({ ...form, checkedAt: e.target.value })}
                className="w-full border rounded p-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">Поисковый запрос *</label>
            <input
              value={form.query}
              onChange={(e) => setForm({ ...form, query: e.target.value })}
              placeholder="Например: невролог москва консультация"
              maxLength={500}
              className="w-full border rounded p-2 text-sm"
            />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.siteMentioned}
                onChange={(e) => setForm({ ...form, siteMentioned: e.target.checked })}
              />
              Сайт упомянут
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.doctorMentioned}
                onChange={(e) => setForm({ ...form, doctorMentioned: e.target.checked })}
              />
              Врач упомянут
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={form.siteLinked}
                onChange={(e) => setForm({ ...form, siteLinked: e.target.checked })}
              />
              Ссылка на сайт есть
            </label>
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">Точность ответа</label>
            <select
              value={form.accuracy}
              onChange={(e) => setForm({ ...form, accuracy: e.target.value })}
              className="w-full border rounded p-2 text-sm"
            >
              <option value="correct">Верно</option>
              <option value="partial">Частично верно</option>
              <option value="incorrect">Неверно</option>
              <option value="not-mentioned">Не упомянут</option>
            </select>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium mb-1">Source URLs (по одному на строку)</label>
              <textarea
                value={form.sourceUrls}
                onChange={(e) => setForm({ ...form, sourceUrls: e.target.value })}
                rows={3}
                placeholder="https://example.com/page"
                className="w-full border rounded p-2 text-sm font-mono"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Конкуренты (по одному на строку)</label>
              <textarea
                value={form.competingSources}
                onChange={(e) => setForm({ ...form, competingSources: e.target.value })}
                rows={3}
                placeholder="Название клиники или сайта"
                className="w-full border rounded p-2 text-sm"
              />
            </div>
          </div>

          <div>
            <label className="block text-sm font-medium mb-1">Заметки</label>
            <textarea
              value={form.notes}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              rows={2}
              maxLength={2000}
              className="w-full border rounded p-2 text-sm"
            />
          </div>

          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="bg-emerald-600 text-white px-6 py-2 rounded font-medium hover:bg-emerald-700 disabled:opacity-50"
            >
              {saving ? "Сохранение..." : "Сохранить проверку"}
            </button>
          </div>
        </form>
      )}

      {/* Фильтры истории */}
      <div className="flex flex-wrap gap-4 mb-4 items-center">
        <div>
          <label className="text-xs font-medium mr-1">Провайдер:</label>
          <select
            value={filterProvider}
            onChange={(e) => setFilterProvider(e.target.value)}
            className="border rounded p-1 text-sm"
          >
            <option value="">Все</option>
            {Object.entries(PROVIDER_LABELS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="text-xs font-medium mr-1">Запрос:</label>
          <input
            value={filterQuery}
            onChange={(e) => setFilterQuery(e.target.value)}
            placeholder="Поиск по запросу..."
            className="border rounded p-1 text-sm w-48"
          />
        </div>
        <span className="text-xs text-charcoal/40">
          {filteredChecks.length} из {geoData?.checks.length ?? 0} проверок
        </span>
      </div>

      {/* История проверок */}
      {filteredChecks.length === 0 ? (
        <div className="text-center py-12 text-charcoal/40">
          {geoData?.checks.length === 0
            ? "Пока нет ни одной GEO-проверки. Нажмите «+ Новая проверка» чтобы добавить."
            : "Нет проверок, соответствующих фильтру."}
        </div>
      ) : (
        <div className="space-y-3">
          {filteredChecks.map((check) => (
            <CheckCard key={check.id} check={check} />
          ))}
        </div>
      )}

      {/* Контрольные запросы */}
      {geoData?.controlQueries && geoData.controlQueries.length > 0 && (
        <details className="mt-8">
          <summary className="text-sm font-medium cursor-pointer text-charcoal/60 hover:text-charcoal">
            Контрольные запросы ({geoData.controlQueries.length})
          </summary>
          <div className="mt-2 flex flex-wrap gap-1">
            {geoData.controlQueries.map((q, i) => (
              <span key={i} className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
                {q}
              </span>
            ))}
          </div>
        </details>
      )}

      {/* Рекомендации */}
      {geoData?.recommendations && geoData.recommendations.length > 0 && (
        <div className="mt-8">
          <h2 className="text-lg font-bold mb-3">Рекомендации</h2>
          <div className="space-y-2">
            {geoData.recommendations.map((rec) => (
              <div key={rec.id} className="bg-blue-50 border border-blue-200 rounded p-3 text-sm">
                <div className="font-medium">{rec.title}</div>
                <div className="text-charcoal/60 mt-1">{rec.reason}</div>
                <div className="text-xs text-charcoal/40 mt-1">
                  Ожидаемый эффект: {rec.expectedEffect}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </main>
  );
}

// ---------------------------------------------------------------------------
// Маленькие компоненты
// ---------------------------------------------------------------------------
function StatCard({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="bg-white border rounded-lg p-4 text-center">
      <div className="text-2xl font-bold">{value}</div>
      <div className="text-xs text-charcoal/60 mt-1">{label}</div>
    </div>
  );
}

function CheckCard({ check }: { check: GeoCheck }) {
  return (
    <div className="bg-white border rounded-lg p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className={`text-xs font-medium px-2 py-0.5 rounded ${PROVIDER_COLORS[check.provider] || "bg-gray-100"}`}>
          {PROVIDER_LABELS[check.provider] || check.provider}
        </span>
        <span className="text-xs bg-slate-100 text-slate-600 px-2 py-0.5 rounded">
          {ACCURACY_LABELS[check.accuracy] || check.accuracy}
        </span>
        <span className="text-xs text-charcoal/40">{formatDate(check.checkedAt)}</span>
      </div>
      <div className="font-medium mb-1">&ldquo;{check.query}&rdquo;</div>
      <div className="flex gap-3 text-xs text-charcoal/60">
        <span className={check.siteMentioned ? "text-emerald-600" : "text-red-400"}>
          {check.siteMentioned ? "✓ Сайт" : "✗ Сайт"}
        </span>
        <span className={check.doctorMentioned ? "text-emerald-600" : "text-red-400"}>
          {check.doctorMentioned ? "✓ Врач" : "✗ Врач"}
        </span>
        <span className={check.siteLinked ? "text-emerald-600" : "text-red-400"}>
          {check.siteLinked ? "✓ Ссылка" : "✗ Ссылка"}
        </span>
      </div>
      {check.sourceUrls.length > 0 && (
        <div className="mt-1 text-xs text-charcoal/40">
          Источники: {check.sourceUrls.map((u, i) => (
            <span key={i}>
              {i > 0 && ", "}
              <a href={u} target="_blank" rel="noopener noreferrer" className="text-blue-600 hover:underline">
                {u.length > 50 ? u.slice(0, 50) + "…" : u}
              </a>
            </span>
          ))}
        </div>
      )}
      {check.competingSources.length > 0 && (
        <div className="mt-1 text-xs text-charcoal/40">
          Конкуренты: {check.competingSources.join(", ")}
        </div>
      )}
      {check.notes && (
        <div className="mt-1 text-xs text-charcoal/40 italic">{check.notes}</div>
      )}
    </div>
  );
}
