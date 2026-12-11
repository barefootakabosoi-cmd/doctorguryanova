import Link from "next/link";

export default function ServiceCta({ title = "Обсудить вашу ситуацию с врачом" }: { title?: string }) {
  return (
    <aside className="my-12 bg-sage p-7 sm:p-9">
      <h2 className="font-serif text-2xl leading-tight text-pine">{title}</h2>
      <p className="mt-3 max-w-xl leading-7 text-ink/65">На онлайн-консультации врач изучит жалобы и обследования, ответит на вопросы и поможет определить следующие шаги.</p>
      <Link href="/#booking" className="mt-6 inline-block bg-pine px-6 py-3 font-semibold text-white transition-colors hover:bg-spruce">Выбрать время приёма</Link>
    </aside>
  );
}
