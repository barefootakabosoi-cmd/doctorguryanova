"use client"

import { useState } from "react"
import type { Recommendation } from "@/lib/marketing/types"
import { cn } from "@/lib/utils"

const priorityLabel: Record<string, string> = {
  high: "Высокий",
  medium: "Средний",
  low: "Низкий",
}

const statusColor: Record<string, string> = {
  "new": "text-pine",
  "in-progress": "text-gold-dark",
  "done": "text-spruce",
  "dismissed": "text-ink/30",
}

interface Props {
  items: Recommendation[]
  onStatusChange?: (id: string, status: string) => Promise<void>
  generatedAt?: string
}

export default function RecommendationsBlock({ items, onStatusChange, generatedAt }: Props) {
  const [updating, setUpdating] = useState<Record<string, boolean>>({})
  const [errors, setErrors] = useState<Record<string, string>>({})

  if (!items || items.length === 0) return null

  const handleChange = async (id: string, status: string) => {
    if (!onStatusChange) return
    setUpdating((prev) => ({ ...prev, [id]: true }))
    setErrors((prev) => ({ ...prev, [id]: "" }))
    try {
      await onStatusChange(id, status)
    } catch (e: unknown) {
      setErrors((prev) => ({
        ...prev,
        [id]: e instanceof Error ? e.message : "Ошибка обновления",
      }))
    }
    setUpdating((prev) => ({ ...prev, [id]: false }))
  }

  return (
    <section>
      <h3 className="font-serif text-lg text-pine mb-3">Что делать дальше</h3>
      {generatedAt && (
        <div className="text-xs text-ink/40 mb-3">
          Сгенерировано {new Date(generatedAt).toLocaleString("ru")}
        </div>
      )}
      <div className="space-y-2">
        {items.map((r) => (
          <div key={r.id} className="border-t border-sage pt-2 pb-1">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-medium text-ink">{r.title}</div>
                <div className="text-xs text-ink/60 mt-0.5">{r.reason}</div>
                <div className="flex gap-3 mt-1 text-xs text-ink/40">
                  <span>Приоритет: {priorityLabel[r.priority] || r.priority}</span>
                  {r.expectedEffect && <span>Ожидаемый эффект: {r.expectedEffect}</span>}
                </div>
                {r.href && (
                  <a
                    href={r.href}
                    className="text-xs text-spruce hover:underline mt-1 inline-block"
                  >
                    Перейти
                  </a>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={cn("text-xs font-medium", statusColor[r.status])}
                >
                  {r.status === "new"
                    ? "Новое"
                    : r.status === "in-progress"
                      ? "В работе"
                      : r.status === "done"
                        ? "Готово"
                        : "Отложено"}
                </span>
                {onStatusChange && r.status !== "done" && r.status !== "dismissed" && (
                  <select
                    value={r.status}
                    onChange={(e) => handleChange(r.id, e.target.value)}
                    disabled={updating[r.id]}
                    className="text-xs border border-sage bg-transparent px-1 py-0.5 text-ink/70 disabled:opacity-40"
                    aria-label={`Статус: ${r.title}`}
                  >
                    <option value="new">Новое</option>
                    <option value="in-progress">В работе</option>
                    <option value="done">Готово</option>
                    <option value="dismissed">Отложено</option>
                  </select>
                )}
              </div>
            </div>
            {errors[r.id] && (
              <div className="text-xs text-red-600 mt-1" role="alert">
                {errors[r.id]}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
