"use client"

interface Props {
  message: string
  onRetry?: () => void
}

export default function ErrorState({ message, onRetry }: Props) {
  return (
    <div className="py-12 text-center" role="alert">
      <div className="text-sm text-red-600 mb-3">{message}</div>
      {onRetry && (
        <button
          onClick={onRetry}
          className="px-3 py-1 text-sm border border-sage text-ink/70 hover:border-ink/30 transition-colors"
        >
          Попробовать снова
        </button>
      )}
    </div>
  )
}
