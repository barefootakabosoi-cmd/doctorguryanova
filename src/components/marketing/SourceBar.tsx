"use client"

import type { SourceState } from "@/lib/marketing/types"
import { cn } from "@/lib/utils"

const dot: Record<string, string> = {
  ok: "bg-spruce",
  partial: "bg-gold-dark",
  empty: "bg-gold-dark",
  "not-configured": "bg-charcoal/30",
  error: "bg-red-600",
}

const statusLabel: Record<string, string> = {
  ok: "работает",
  partial: "неполные данные",
  empty: "нет данных",
  "not-configured": "не настроено",
  error: "ошибка",
}

export default function SourceBar({ sources }: { sources: SourceState[] }) {
  if (!sources || sources.length === 0) return null

  const okCount = sources.filter((s) => s.status === "ok").length
  const partialCount = sources.filter((s) => s.status === "partial").length
  const total = sources.length
  const allOk = okCount === total

  let summary: string
  if (allOk) {
    summary = "Все источники работают"
  } else if (okCount > 0 && partialCount > 0) {
    summary = `${okCount} из ${total} работают, ${partialCount} с ограничениями`
  } else if (okCount > 0) {
    summary = `${okCount} из ${total} источников работают`
  } else {
    summary = "Источники недоступны"
  }

  return (
    <div
      role="status"
      className={cn(
        "border-l-4 pl-3 py-2 text-sm flex flex-wrap items-center gap-x-4 gap-y-1",
        allOk ? "border-spruce" : "border-gold-dark"
      )}
    >
      <span className="font-medium text-ink">{summary}</span>
      {sources.map((s) => (
        <span key={s.id} className="inline-flex items-center gap-1.5 text-ink/70">
          <span className={cn("inline-block w-1.5 h-1.5 rounded-full", dot[s.status] || dot.error)} />
          {s.label}
          <span className="text-xs text-ink/40">— {statusLabel[s.status] || s.status}</span>
          {s.message && s.status !== "ok" && (
            <span className="text-xs text-ink/50">— {s.message}</span>
          )}
        </span>
      ))}
    </div>
  )
}
