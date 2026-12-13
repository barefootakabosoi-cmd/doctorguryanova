"use client"

import type { MarketingPeriod } from "@/lib/marketing/types"

const options: { key: MarketingPeriod; label: string }[] = [
  { key: "7d", label: "7 дней" },
  { key: "30d", label: "30 дней" },
  { key: "90d", label: "90 дней" },
]

export default function PeriodSelector({
  value,
  onChange,
}: {
  value: MarketingPeriod
  onChange: (v: MarketingPeriod) => void
}) {
  return (
    <div className="flex gap-0.5" role="radiogroup" aria-label="Период">
      {options.map((o) => (
        <button
          key={o.key}
          role="radio"
          aria-checked={value === o.key}
          onClick={() => onChange(o.key)}
          className={
            "px-3 py-1 text-sm border transition-colors " +
            (value === o.key
              ? "bg-pine text-cream border-pine"
              : "bg-transparent text-ink/60 border-sage hover:border-ink/30")
          }
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
