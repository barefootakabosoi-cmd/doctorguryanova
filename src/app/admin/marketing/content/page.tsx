"use client"

import { useState, useMemo } from "react"
import type { MarketingPeriod, ContentData, EditorialItem } from "@/lib/marketing/types"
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
import type { ContentRow, ContentOpportunity } from "@/lib/marketing/types"

const statusBadge: Record<string, string> = {
  published: "bg-sage text-pine",
  draft: "bg-porcelain text-ink/50",
}

export default function ContentPage() {
  const [period, setPeriod] = useState<MarketingPeriod>("30d")
  const [search, setSearch] = useState("")
  const [filterStatus, setFilterStatus] = useState<string>("all")
  const { data, loading, error, refresh } = useApi<ContentData>("/api/marketing/content", period)

  // Editorial form state
  const [showForm, setShowForm] = useState(false)
  const [topic, setTopic] = useState("")
  const [plannedDate, setPlannedDate] = useState("")
  const [notes, setNotes] = useState("")
  const [draftId, setDraftId] = useState("")
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState("")

  // Status change state
  const [statusUpdating, setStatusUpdating] = useState<Record<string, boolean>>({})
  const [statusError, setStatusError] = useState("")

  const filtered = useMemo(() => {
    if (!data?.articles) return []
    let rows = data.articles
    if (filterStatus !== "all") {
      rows = rows.filter((r) => r.status === filterStatus)
    }
    if (search) {
      const q = search.toLowerCase()
      rows = rows.filter((r) => r.title.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q))
    }
    return rows
  }, [data?.articles, filterStatus, search])

  const handleCreateEditorial = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!topic.trim() || !plannedDate) return
    setSaving(true)
    setSaveError("")
    try {
      const body: Record<string, unknown> = { topic: topic.trim(), plannedDate }
      if (notes.trim()) body.notes = notes.trim()
      if (draftId.trim()) body.draftId = draftId.trim()
      const res = await fetch("/api/marketing/editorial", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => null)
        throw new Error(err?.error || `HTTP ${res.status}`)
      }
      setTopic("")
      setPlannedDate("")
      setNotes("")
      setDraftId("")
      setShowForm(false)
      refresh()
    } catch (e: unknown) {
      setSaveError(e instanceof Error ? e.message : "Ошибка сохранения")
    }
    setSaving(false)
  }

  const handleStatusChange = async (id: string, status: string) => {
    setStatusUpdating((prev) => ({ ...prev, [id]: true }))
    setStatusError("")
    try {
      const res = await fetch("/api/marketing/editorial", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => null)
        throw new Error(err?.error || `HTTP ${res.status}`)
      }
      refresh()
    } catch (e: unknown) {
      setStatusError(e instanceof Error ? e.message : "Ошибка обновления статуса")
    }
    setStatusUpdating((prev) => ({ ...prev, [id]: false }))
  }

  if (loading) return <LoadingState />
  if (error) return <ErrorState message={error} onRetry={refresh} />
  if (!data) return <LoadingState />

  const { opportunities, editorialPlan } = data

  const columns: Column<ContentRow>[] = [
    {
      key: "title",
      header: "Материал",
      render: (r) => (
        <div className="min-w-0">
          <a href={r.url} className="text-sm text-spruce hover:underline">
            {r.title}
          </a>
          <span
            className={cn(
              "text-xs ml-2 px-1.5 py-0.5",
              statusBadge[r.status] || "bg-porcelain text-ink/40"
            )}
          >
            {r.status === "published" ? "Опубликовано" : "Черновик"}
          </span>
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
      key: "searchVisits",
      header: "Поисковые",
      render: (r) =>
        r.searchVisits !== null ? r.searchVisits.toLocaleString("ru") : <span className="text-ink/30">—</span>,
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
          <span className="text-xs text-ink/50">{new Date(r.updatedAt).toLocaleDateString("ru")}</span>
        ) : r.publishedAt ? (
          <span className="text-xs text-ink/50">{new Date(r.publishedAt).toLocaleDateString("ru")}</span>
        ) : (
          <span className="text-ink/30">—</span>
        ),
      className: "text-right",
    },
  ]

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-2xl text-pine">Контент</h1>
        <div className="flex items-center gap-3">
          <PeriodSelector value={period} onChange={setPeriod} />
          <RefreshButton loading={loading} onRefresh={refresh} />
          <CsvLink href={`/api/marketing/export?section=content&period=${period}`} />
        </div>
      </div>

      <SourceBar sources={data.sources} />

      {/* Filter */}
      <div className="flex flex-wrap items-center gap-3">
        <SearchFilter value={search} onChange={setSearch} placeholder="Поиск по названию…" />
        <select
          value={filterStatus}
          onChange={(e) => setFilterStatus(e.target.value)}
          className="px-2 py-1 text-sm border border-sage bg-transparent text-ink/70"
          aria-label="Фильтр по статусу"
        >
          <option value="all">Все</option>
          <option value="published">Опубликовано</option>
          <option value="draft">Черновики</option>
        </select>
      </div>

      {/* Articles table */}
      {filtered.length > 0 ? (
        <DataTable columns={columns} rows={filtered} keyFn={(r) => r.slug} />
      ) : (
        <EmptyState
          message={
            search || filterStatus !== "all"
              ? "Ничего не найдено"
              : "Нет материалов за выбранный период"
          }
        />
      )}

      {/* Opportunities */}
      {opportunities && opportunities.length > 0 && (
        <section>
          <h2 className="font-serif text-lg text-pine mb-3">Возможности</h2>
          <div className="space-y-2">
            {opportunities.map((opp) => (
              <div key={opp.id} className="border-t border-sage pt-2 pb-1">
                <div className="text-sm font-medium text-ink">{opp.topic}</div>
                <div className="text-xs text-ink/60 mt-0.5">{opp.reason}</div>
                <div className="text-xs text-ink/40 mt-0.5">
                  {opp.kind === "new-article"
                    ? "Новая статья"
                    : opp.kind === "update-article"
                      ? "Обновление статьи"
                      : opp.kind === "internal-links"
                        ? "Внутренние ссылки"
                        : "Страница услуги"}
                  {opp.visits !== undefined && ` · ${opp.visits.toLocaleString("ru")} визитов`}
                </div>
                {opp.href && (
                  <a href={opp.href} className="text-xs text-spruce hover:underline mt-1 inline-block">
                    Перейти
                  </a>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Editorial plan */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-serif text-lg text-pine">Редакционный план</h2>
          <button
            onClick={() => setShowForm(!showForm)}
            className="px-3 py-1 text-sm border border-sage text-ink/70 hover:border-ink/30 transition-colors"
          >
            {showForm ? "Отмена" : "Добавить"}
          </button>
        </div>

        {/* Create form */}
        {showForm && (
          <form onSubmit={handleCreateEditorial} className="border border-sage p-4 mb-4 space-y-3">
            <div>
              <label className="block text-xs text-ink/50 mb-1">Тема</label>
              <input
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                required
                className="w-full px-2 py-1 text-sm border border-sage bg-transparent text-ink"
                placeholder="Например: «Остеопатия при головных болях»"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-ink/50 mb-1">Дата</label>
                <input
                  type="date"
                  value={plannedDate}
                  onChange={(e) => setPlannedDate(e.target.value)}
                  required
                  className="w-full px-2 py-1 text-sm border border-sage bg-transparent text-ink"
                />
              </div>
              <div>
                <label className="block text-xs text-ink/50 mb-1">ID черновика (если есть)</label>
                <input
                  value={draftId}
                  onChange={(e) => setDraftId(e.target.value)}
                  className="w-full px-2 py-1 text-sm border border-sage bg-transparent text-ink"
                  placeholder="Опционально"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-ink/50 mb-1">Заметки</label>
              <textarea
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                rows={2}
                className="w-full px-2 py-1 text-sm border border-sage bg-transparent text-ink"
                placeholder="Опционально"
              />
            </div>
            {saveError && (
              <div className="text-xs text-red-600" role="alert">{saveError}</div>
            )}
            <button
              type="submit"
              disabled={saving || !topic.trim() || !plannedDate}
              className="px-4 py-1 text-sm bg-pine text-cream disabled:opacity-40 transition-opacity"
            >
              {saving ? "Сохранение…" : "Добавить в план"}
            </button>
          </form>
        )}

        {/* Editorial list by date */}
        {editorialPlan && editorialPlan.length > 0 ? (
          <div>
            {statusError && (
              <div className="text-xs text-red-600 mb-2" role="alert">{statusError}</div>
            )}
            {groupByDate(editorialPlan).map(({ date, items }) => (
              <div key={date} className="mb-4">
                <div className="text-xs font-medium text-ink/50 mb-1">
                  {new Date(date).toLocaleDateString("ru", { weekday: "short", day: "numeric", month: "long" })}
                </div>
                <div className="space-y-1">
                  {items.map((item) => (
                    <div key={item.id} className="border-t border-sage py-2 flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-sm text-ink">{item.topic}</div>
                        {item.notes && (
                          <div className="text-xs text-ink/50 mt-0.5">{item.notes}</div>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <select
                          value={item.status}
                          onChange={(e) => handleStatusChange(item.id, e.target.value)}
                          disabled={statusUpdating[item.id]}
                          className="text-xs border border-sage bg-transparent px-1 py-0.5 text-ink/70 disabled:opacity-40"
                          aria-label={`Статус: ${item.topic}`}
                        >
                          <option value="planned">Запланировано</option>
                          <option value="draft">Черновик</option>
                          <option value="review">На проверке</option>
                          <option value="published">Опубликовано</option>
                        </select>
                        {item.draftId && (
                          <a
                            href={`/admin/content/${item.draftId}`}
                            className="text-xs text-spruce hover:underline"
                          >
                            Редактировать
                          </a>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState
            message="Редакционный план пуст"
            action={{ label: "Добавить первую тему", onClick: () => setShowForm(true) }}
          />
        )}
      </section>
    </div>
  )
}

function groupByDate(items: EditorialItem[]) {
  const map = new Map<string, EditorialItem[]>()
  for (const item of items) {
    const key = item.plannedDate
    if (!map.has(key)) map.set(key, [])
    map.get(key)!.push(item)
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, items]) => ({ date, items }))
}
