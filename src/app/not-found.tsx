import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-porcelain px-6 py-24 text-center">
      <p className="mb-4 text-sm font-semibold uppercase tracking-widest text-spruce">Ошибка 404</p>
      <h1 className="font-serif text-4xl text-pine">Страница не найдена</h1>
      <p className="mx-auto mt-4 max-w-lg text-ink/60">
        Возможно, адрес изменился или в ссылке есть ошибка. Вернитесь на главную или выберите статью в блоге.
      </p>
      <div className="mt-8 flex flex-wrap justify-center gap-4">
        <Link
          href="/"
          className="bg-pine px-6 py-3 font-medium text-white transition-colors hover:bg-spruce"
        >
          На главную
        </Link>
        <Link
          href="/blog"
          className="border border-pine/20 px-6 py-3 font-medium text-ink/75 transition-colors hover:border-gold hover:text-gold"
        >
          Перейти в блог
        </Link>
      </div>
    </main>
  );
}
