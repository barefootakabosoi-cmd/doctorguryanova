"use client"

interface Props {
  value: string
  onChange: (v: string) => void
  placeholder?: string
}

export default function SearchFilter({
  value,
  onChange,
  placeholder = "Поиск…",
}: Props) {
  return (
    <input
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      className="w-full max-w-xs px-2 py-1 text-sm border border-sage bg-transparent text-ink placeholder:text-ink/30 focus:outline-none focus:border-ink/40"
    />
  )
}
