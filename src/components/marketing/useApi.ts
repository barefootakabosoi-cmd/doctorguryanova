"use client"

import { useState, useEffect, useCallback } from "react"
import { extractApiError } from "./api-error"

export interface UseApiResult<T> {
  data: T | null
  loading: boolean
  error: string | null
  refresh: () => void
}

export function useApi<T>(url: string, period?: string): UseApiResult<T> {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [key, setKey] = useState(0)
  const refresh = useCallback(() => setKey((k) => k + 1), [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError(null)
    const params = period ? new URLSearchParams({ period }) : ""
    const fullUrl = params ? `${url}?${params}` : url
    fetch(fullUrl)
      .then(async (r) => {
        if (!r.ok) {
          const msg = await extractApiError(r)
          throw new Error(msg)
        }
        return r.json()
      })
      .then((d) => { if (!cancelled) { setData(d); setLoading(false) } })
      .catch((e) => { if (!cancelled) { setError(e.message); setLoading(false) } })
    return () => { cancelled = true }
  }, [url, period, key])

  return { data, loading, error, refresh }
}
