import Link from "next/link";

const methods = [
  { title: "Неврология", desc: "Головные боли, головокружение, боли в спине, невралгии.", href: "/nevrologiya" },
  { title: "Рефлексотерапия", desc: "Показания к иглоукалыванию и обучение точечному массажу.", href: "/refleksoterapiya" },
  { title: "Гирудотерапия", desc: "Оценка показаний и противопоказаний перед процедурой.", href: "/girudoterapiya" },
  { title: "Остеопатия", desc: "Функциональная оценка движения, осанки и мышечного напряжения.", href: "/osteopatiya" },
  { title: "Мануальная терапия", desc: "Разбор болей в спине и мягких техник самостоятельной работы.", href: "/manualnaya-terapiya" },
];

export default function Methods() {
  return (
    <section className="mx-auto max-w-6xl px-6 py-20 sm:py-24">
      <div className="grid gap-8 md:grid-cols-[.7fr_1.3fr]">
        <div>
          <h2 className="font-serif text-4xl leading-tight text-pine">Направления консультаций</h2>
          <p className="mt-4 max-w-sm leading-7 text-ink/65">Выберите направление, чтобы узнать, чем полезна онлайн-встреча с врачом.</p>
        </div>
        <div className="border-t border-pine/20">
          {methods.map((method) => (
            <Link key={method.title} href={method.href} className="group grid gap-2 border-b border-pine/15 py-5 transition-colors hover:bg-white sm:grid-cols-[.8fr_1.2fr_auto] sm:items-center sm:px-3">
              <h3 className="font-serif text-xl text-pine">{method.title}</h3>
              <p className="text-sm leading-6 text-ink/65">{method.desc}</p>
              <span aria-hidden="true" className="hidden text-xl text-spruce transition-transform group-hover:translate-x-1 sm:block">→</span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
