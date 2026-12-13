export default function LoadingState({ text = "Загрузка…" }: { text?: string }) {
  return (
    <div className="py-12 text-center text-sm text-ink/40" role="status" aria-live="polite">
      {text}
    </div>
  )
}
