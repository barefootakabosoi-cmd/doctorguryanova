interface Props {
  message?: string
  action?: { label: string; href?: string; onClick?: () => void }
}

export default function EmptyState({ message, action }: Props) {
  return (
    <div className="py-12 text-center border-t border-sage">
      <div className="text-sm text-ink/40">{message || "Нет данных"}</div>
      {action && (
        <div className="mt-3">
          {action.href ? (
            <a href={action.href} className="text-sm text-spruce hover:underline">
              {action.label}
            </a>
          ) : (
            <button
              onClick={action.onClick}
              className="text-sm text-spruce hover:underline"
            >
              {action.label}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
