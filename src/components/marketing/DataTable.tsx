"use client"

import { cn } from "@/lib/utils"

export interface Column<T> {
  key: string
  header: string
  render: (row: T) => React.ReactNode
  className?: string
  sortable?: boolean
}

interface Props<T> {
  columns: Column<T>[]
  rows: T[]
  keyFn: (row: T) => string
  emptyMessage?: string
}

export default function DataTable<T>({ columns, rows, keyFn, emptyMessage }: Props<T>) {
  if (rows.length === 0) {
    return (
      <div className="text-sm text-ink/40 py-6 text-center border-t border-sage">
        {emptyMessage || "Нет данных"}
      </div>
    )
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="border-b border-sage">
            {columns.map((col) => (
              <th
                key={col.key}
                className={cn(
                  "text-left text-xs font-medium text-ink/50 pb-2 pr-4 whitespace-nowrap",
                  col.className
                )}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={keyFn(row)} className="border-b border-sage/50 last:border-0">
              {columns.map((col) => (
                <td
                  key={col.key}
                  className={cn("py-2 pr-4 text-ink align-top", col.className)}
                >
                  {col.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
