"use client"

import { useState, useMemo } from "react"
import type { MarketingPeriod, SeoData, SearchQueryRow } from "@/lib/marketing/types"
import { useApi } from "@/components/marketing/useApi"
import PeriodSelector from "@/components/marketing/PeriodSelector"
import SourceBar from "@/components/marketing/SourceBar"
import DataTable, { type Column } from "@/components/marketing/DataTable"
import SearchFilter from "@/components/marketing/SearchFilter"
import RefreshButton from "@/components/marketing/RefreshButton"
import LoadingState from "@/components/marketing/LoadingState"
import ErrorState from "@/components/marketing/ErrorState"
import EmptyState from "@/components/marketing/EmptyState"
import CsvLink from "@/components/marketing/CsvLink"
import { cn } from "@/lib/utils"

const sourceLabel: Record<string, string> = {
  metrika: "Яндекс.Метрика",
  "google-search-console": "Google Search Console",
  "yandex-webmaster": "Яндекс.Вебмастер",
}

export default function QueriesPage() {
  const [period, setPeriod] = useState<MarketingPeriod>("30d")
  const [search, setSearch] = useState("")
  const [sourceFilter, setSourceFilter] = useState<string>("all")
  const { data, loading, error, refresh } = useApi<SeoData>("/api/marketing/seo", period)

  const filtered = useMemo(() => {
    if (!data?.queries) return []
    let rows = data.queries
    if (sourceFilter !== "all") {
      rows = rows.filter((r) => r.source === sourceFilter)
    }
    if (search) {
      const q = search.toLowerCase()
      rows = rows.filter((r) => r.phrase.toLowerCase().includes(q))
    }
    return rows
  }, [data?.queries, sourceFilter, search])

  if (loading) return <LoadingState />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return <LoadingState />

  const sources = data.sources

  const columns: Column<SearchQueryRow>[] = [
    {
      key: "phrase",
      header: "Запрос",
      render: (r) => <span className="font-medium">{r.phrase}</span>,
    },
    {
      key: "source",
      header: "Источник",
      render: (r) => (
        <span className="text-xs text-ink/50">{sourceLabel[r.source] || r.source}</span>
      ),
    },
    {
      key: "visits",
      header: "Визиты",
      render: (r) =>
        r.visits !== null ? r.visits.toLocaleString("ru") : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "impressions",
      header: "Показы",
      render: (r) =>
        r.impressions !== null ? r.impressions.toLocaleString("ru") : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "clicks",
      header: "Клики",
      render: (r) =>
        r.clicks !== null ? r.clicks.toLocaleString("ru") : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "ctr",
      header: "CTR",
      render: (r) =>
        r.ctr !== null ? `${r.ctr.toFixed(1)}%` : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "position",
      header: "Позиция",
      render: (r) =>
        r.position !== null ? r.position.toFixed(1) : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "landing",
      header: "Целевая страница",
      render: (r) =>
        r.landingPage ? (
          <a href={r.landingPage} className="text-xs text-spruce hover:underline break-all">
            {r.landingPage}
          </a>
        ) : (
          <span className="text-ink/30">—</span>
        ),
    },
  ]

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl text-pine">Поисковые запросы</h1>
        <div className="flex items-center gap-3">
          <PeriodSelector value={period} onChange={setPeriod} />
          <RefreshButton loading={loading} onRefresh={refresh} />
          <CsvLink href={`/api/marketing/export?section=queries&period=${period}`} />
        </div>
      </div>

      <SourceBar sources={sources} />

      {/* Explicit GSC/Webmaster connection status */}
      {data && (
        <div className="space-y-1">
          {sources.filter(s => s.id === "google-search-console" || s.id === "yandex-webmaster").map(s => (
            s.status === "not-configured" || s.status === "error" || (s.status === "empty" && data.queries.filter(q => q.source === s.id).length === 0) ? (
              <div key={s.id} className="flex items-center gap-2 text-xs px-3 py-1.5 rounded bg-amber/5 border border-amber/20 text-ink/60">
                <span className="font-medium">{s.label}</span>
                <span>{s.message || "не подключён — данные недоступны"}</span>
              </div>
            ) : null
          ))}
          {!sources.some(s => s.id === "google-search-console" || s.id === "yandex-webmaster") && (
            <div className="flex items-center gap-2 text-xs px-3 py-1.5 rounded bg-amber/5 border border-amber/20 text-ink/60">
              <span className="font-medium">Google Search Console</span>
              <span>не подключён — данные недоступны</span>
            </div>
          )}
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <SearchFilter value={search} onChange={setSearch} placeholder="Поиск по запросам…" />
        <select
          value={sourceFilter}
          onChange={(e) => setSourceFilter(e.target.value)}
          className="px-2 py-1 text-sm border border-sage bg-transparent text-ink/70"
          aria-label="Фильтр по источнику"
        >
          <option value="all">Все источники</option>
          <option value="metrika">Яндекс.Метрика</option>
          <option value="google-search-console">Google Search Console</option>
          <option value="yandex-webmaster">Яндекс.Вебмастер</option>
        </select>
        <span className="text-xs text-ink/40">{filtered.length} запросов</span>
      </div>

      {/* Table */}
      {filtered.length > 0 ? (
        <DataTable columns={columns} rows={filtered} keyFn={(r) => `${r.source}:${r.phrase}`} />
      ) : (
        <EmptyState
          message={
            search || sourceFilter !== "all"
              ? "Ничего не найдено"
              : "Нет данных по поисковым запросам за выбранный период"
          }
        />
      )}
    </div>
  )
}
