import Link from "next/link";

export default function NotFound() {
  return (
    <main className="min-h-screen bg-cream px-6 py-24 text-center text-charcoal">
      <p className="mb-4 text-sm font-semibold uppercase tracking-widest text-gold">Ошибка 404</p>
      <h1 className="mb-4 font-serif text-4xl">Страница не найдена</h1>
      <p className="mx-auto mb-8 max-w-lg text-charcoal/60">
        Возможно, адрес изменился или в ссылке есть ошибка. Вернитесь на главную или выберите статью в блоге.
      </p>
      <div className="flex flex-wrap justify-center gap-4">
        <Link href="/" className="rounded-full bg-charcoal px-6 py-3 font-medium text-cream transition-colors hover:bg-gold">
          На главную
        </Link>
        <Link href="/blog" className="rounded-full border border-charcoal/20 px-6 py-3 font-medium transition-colors hover:border-gold hover:text-gold">
          Перейти в блог
        </Link>
      </div>
    </main>
  );
}
