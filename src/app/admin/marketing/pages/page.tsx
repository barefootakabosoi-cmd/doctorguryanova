"use client"

import { useState, useMemo } from "react"
import type { MarketingPeriod, SeoData, PageRow } from "@/lib/marketing/types"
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

const typeLabel: Record<string, string> = {
  home: "Главная",
  service: "Услуга",
  article: "Статья",
  blog: "Блог",
  legal: "Правовая",
  other: "Другое",
}

export default function PagesPage() {
  const [period, setPeriod] = useState<MarketingPeriod>("30d")
  const [search, setSearch] = useState("")
  const { data, loading, error, refresh } = useApi<SeoData>("/api/marketing/seo", period)

  const filtered = useMemo(() => {
    if (!data?.pages) return []
    if (!search) return data.pages
    const q = search.toLowerCase()
    return data.pages.filter((p) => p.url.toLowerCase().includes(q))
  }, [data?.pages, search])

  if (loading) return <LoadingState />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return <LoadingState />

  const columns: Column<PageRow>[] = [
    {
      key: "url",
      header: "Страница",
      render: (r) => (
        <div className="min-w-0">
          <a href={r.url} className="text-sm text-spruce hover:underline break-all">
            {r.url}
          </a>
          <span className={cn("text-xs ml-2 text-ink/40")}>{typeLabel[r.type] || r.type}</span>
        </div>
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
      key: "change",
      header: "Изменение",
      render: (r) =>
        r.changePct !== null ? (
          <span className={r.changePct > 0 ? "text-spruce" : "text-red-600"}>
            {r.changePct > 0 ? "+" : ""}
            {r.changePct.toFixed(1)}%
          </span>
        ) : (
          <span className="text-ink/30">—</span>
        ),
      className: "text-right tabular-nums",
    },
    {
      key: "conversions",
      header: "Конверсии",
      render: (r) =>
        r.conversions !== null ? r.conversions.toLocaleString("ru") : <span className="text-ink/30">—</span>,
      className: "text-right tabular-nums",
    },
    {
      key: "updated",
      header: "Обновлено",
      render: (r) =>
        r.updatedAt ? (
          <span className="text-xs text-ink/50">
            {new Date(r.updatedAt).toLocaleDateString("ru")}
          </span>
        ) : (
          <span className="text-ink/30">—</span>
        ),
      className: "text-right",
    },
  ]

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl text-pine">Страницы</h1>
        <div className="flex items-center gap-3">
          <PeriodSelector value={period} onChange={setPeriod} />
          <RefreshButton loading={loading} onRefresh={refresh} />
          <CsvLink href={`/api/marketing/export?section=pages&period=${period}`} />
        </div>
      </div>

      <SourceBar sources={data.sources} />

      <div className="flex flex-wrap items-center gap-3">
        <SearchFilter value={search} onChange={setSearch} placeholder="Поиск по URL…" />
        <span className="text-xs text-ink/40">{filtered.length} страниц</span>
      </div>

      {filtered.length > 0 ? (
        <DataTable columns={columns} rows={filtered} keyFn={(r) => r.url} />
      ) : (
        <EmptyState
          message={search ? "Ничего не найдено" : "Нет данных по страницам за выбранный период"}
        />
      )}
    </div>
  )
}
