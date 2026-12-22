import Link from "next/link";
import { getService } from "@/lib/services";
import Reveal from "./Reveal";

const methods = [
  { id: "nevro", title: "Консультация невролога", desc: "Головные боли, головокружение, боли в спине, невралгии. Разбор жалоб, обследований и медицинских заключений.", href: "/nevrologiya" },
  { id: "reflex", title: "Рефлексотерапия", desc: "Показания к иглоукалыванию и обучение точечному массажу.", href: "/refleksoterapiya" },
  { id: "integrative", title: "Интегративная и превентивная медицина", desc: "Комплексный подход к здоровью: образ жизни, питание, профилактика.", href: "/integrativnaya-meditsina" },
  { id: "nutritio", title: "Нутрициология", desc: "Оценка рациона, дефицитов и нутритивной поддержки при неврологических нарушениях.", href: "/nutritsiologiya" },
  { id: "complex", title: "Комплексная консультация", desc: "Расширенный приём с разбором всех направлений и индивидуальным планом.", href: "/kompleksnaya-konsultatsiya" },
];

export default function Methods() {
  return (
    <Reveal>
      <section className="mx-auto max-w-6xl px-6 py-20 sm:py-24">
        <div className="grid gap-8 md:grid-cols-[.7fr_1.3fr]">
          <div>
            <h2 className="font-serif text-4xl leading-tight text-pine accent-gold">Направления и стоимость</h2>
            <p className="mt-6 max-w-sm leading-7 text-ink/65">Выберите направление, чтобы узнать о консультации. Стоимость указана в рублях.</p>
          </div>
          <div className="border-t border-pine/20">
            {methods.map((method, i) => {
              const service = getService(method.id);
              return (
                <Link key={method.title} href={method.href} className="group grid gap-2 border-b border-pine/15 py-5 transition-all duration-300 hover:bg-white hover:shadow-sm hover:border-pine/30 sm:grid-cols-[.8fr_1.2fr_auto] sm:items-center sm:px-3" style={{ animationDelay: `${i * 0.05}s` }}>
                  <h3 className="font-serif text-xl text-pine group-hover:text-spruce transition-colors">{method.title}</h3>
                  <p className="text-sm leading-6 text-ink/65">{method.desc}</p>
                  <span className="whitespace-nowrap font-semibold text-pine">{service?.price.toLocaleString("ru-RU")} ₽</span>
                </Link>
              );
            })}
          </div>
        </div>
      </section>
    </Reveal>
  );
}
