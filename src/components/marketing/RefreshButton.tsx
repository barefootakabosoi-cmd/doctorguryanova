"use client"

import { useState } from "react"
import { extractApiError } from "./api-error"

interface Props {
  loading: boolean
  onRefresh: () => void
}

export default function RefreshButton({ loading: parentLoading, onRefresh }: Props) {
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState("")

  const handleClick = async () => {
    setBusy(true)
    setErr("")
    try {
      const res = await fetch("/api/marketing/refresh", { method: "POST" })
      if (!res.ok) {
        const msg = await extractApiError(res)
        throw new Error(msg)
      }
      onRefresh()
    } catch (e: unknown) {
      setErr(e instanceof Error ? e.message : "Ошибка обновления")
    }
    setBusy(false)
  }

  const isLoading = parentLoading || busy

  return (
    <div className="flex items-center gap-2">
      <button
        onClick={handleClick}
        disabled={isLoading}
        className={
          "px-3 py-1 text-sm border border-sage text-ink/70 hover:border-ink/30 " +
          "disabled:opacity-40 transition-colors"
        }
      >
        {isLoading ? "Обновление…" : "Обновить"}
      </button>
      {err && (
        <span className="text-xs text-red-600" role="alert">
          {err}
        </span>
      )}
    </div>
  )
}
