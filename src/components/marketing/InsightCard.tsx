"use client"

import type { Insight } from "@/lib/marketing/types"
import { cn } from "@/lib/utils"

const kindStyle: Record<string, string> = {
  positive: "text-spruce",
  negative: "text-red-600",
  neutral: "text-ink/70",
  opportunity: "text-gold-dark",
}

export default function InsightCard({ insights }: { insights: Insight[] }) {
  if (!insights || insights.length === 0) return null

  return (
    <section>
      <h3 className="font-serif text-lg text-pine mb-3">Что происходит</h3>
      <div className="space-y-2">
        {insights.map((ins, i) => (
          <div key={i} className="border-l-2 border-sage pl-3 py-1">
            <div className={cn("text-sm font-medium", kindStyle[ins.kind] || "text-ink")}>
              {ins.title}
            </div>
            <div className="text-xs text-ink/60 mt-0.5">{ins.detail}</div>
            {ins.href && (
              <a
                href={ins.href}
                className="text-xs text-spruce hover:underline mt-0.5 inline-block"
              >
                Подробнее
              </a>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
