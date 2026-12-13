"use client"

import { cn } from "@/lib/utils"

interface Props {
  label: string
  current: number | null
  previous: number | null
  changePct: number | null
  format?: (n: number) => string
}

function fmt(n: number): string {
  if (n >= 1_000_000) return (n / 1_000_000).toFixed(1) + "M"
  if (n >= 1_000) return (n / 1_000).toFixed(1) + "K"
  return String(n)
}

export default function MetricCard({ label, current, previous, changePct, format }: Props) {
  if (current === null) {
    return (
      <div>
        <div className="text-xs text-ink/50 mb-0.5">{label}</div>
        <div className="text-xl font-serif text-ink/30">нет данных</div>
      </div>
    )
  }

  const display = format ? format(current) : fmt(current)
  const changed = changePct !== null && changePct !== 0
  const positive = changePct !== null && changePct > 0

  return (
    <div>
      <div className="text-xs text-ink/50 mb-0.5">{label}</div>
      <div className="text-xl font-serif text-ink">{display}</div>
      {changed && (
        <div
          className={cn(
            "text-xs mt-0.5",
            positive ? "text-spruce" : "text-red-600"
          )}
        >
          {positive ? "+" : ""}
          {changePct!.toFixed(1)}% к прошлому периоду
        </div>
      )}
      {!changed && previous !== null && (
        <div className="text-xs text-ink/30 mt-0.5">без изменений</div>
      )}
    </div>
  )
}
