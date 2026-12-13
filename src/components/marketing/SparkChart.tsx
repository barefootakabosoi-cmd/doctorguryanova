/* Простой SVG спарклайн — линия по точкам */

interface Props {
  values: (number | null)[]
  width?: number
  height?: number
  className?: string
  color?: string
}

export default function SparkChart({
  values,
  width = 120,
  height = 32,
  className = "",
  color = "#28665D",
}: Props) {
  const clean = values.filter((v): v is number => v !== null)
  if (clean.length < 2) return null

  const max = Math.max(...clean)
  const min = Math.min(...clean)
  const range = max - min || 1
  const stepX = width / (clean.length - 1)

  const pts = clean
    .map((v, i) => `${i * stepX},${height - ((v - min) / range) * (height - 4) - 2}`)
    .join(" ")

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      className={className}
      aria-hidden
    >
      <polyline fill="none" stroke={color} strokeWidth="1.5" points={pts} />
    </svg>
  )
}
