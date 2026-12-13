"use client"

interface Props {
  href: string
  label?: string
}

export default function CsvLink({ href, label = "CSV" }: Props) {
  return (
    <a
      href={href}
      download
      className="text-xs text-ink/40 hover:text-spruce transition-colors"
    >
      ↓ {label}
    </a>
  )
}
