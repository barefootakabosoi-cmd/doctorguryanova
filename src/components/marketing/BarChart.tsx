/* Простая SVG столбчатая диаграмма */

interface Bar {
  label: string
  value: number | null
  color?: string
}

interface Props {
  bars: Bar[]
  height?: number
  maxBarWidth?: number
  showLabels?: boolean
}

export default function BarChart({
  bars,
  height = 120,
  maxBarWidth = 48,
  showLabels = true,
}: Props) {
  const clean = bars.filter((b) => b.value !== null) as { label: string; value: number; color?: string }[]
  if (clean.length === 0) return null

  const max = Math.max(...clean.map((b) => b.value))
  const n = clean.length
  const w = Math.min(maxBarWidth, 640 / n - 8)

  return (
    <svg
      viewBox={`0 0 ${n * (w + 8)} ${height + (showLabels ? 20 : 0)}`}
      className="w-full max-w-full"
      aria-label="Столбчатая диаграмма"
      role="img"
    >
      {clean.map((b, i) => {
        const barH = (b.value / max) * height
        const x = i * (w + 8) + 4
        const y = height - barH
        return (
          <g key={i}>
            <rect
              x={x}
              y={y}
              width={w}
              height={barH}
              fill={b.color || "#DDEAE5"}
              rx={1}
            />
            {showLabels && (
              <text
                x={x + w / 2}
                y={height + 14}
                textAnchor="middle"
                className="text-[10px] fill-ink/50"
              >
                {b.label}
              </text>
            )}
          </g>
        )
      })}
    </svg>
  )
}
