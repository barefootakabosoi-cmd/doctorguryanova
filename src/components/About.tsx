import Image from "next/image";
import Reveal from "./Reveal";

const facts = ["Врач высшей категории", "49 лет клинической практики", "Интерпретация анализов и обследований", "1-й МГМУ им. И. М. Сеченова"];

export default function About() {
  return (
    <Reveal>
      <section id="about" className="bg-white py-20 sm:py-24">
        <div className="mx-auto grid max-w-6xl gap-12 px-6 md:grid-cols-[1.15fr_.85fr] md:items-center">
          <div>
            <p className="mb-4 text-sm font-semibold text-spruce">Личный подход, а не конвейер</p>
            <h2 className="font-serif text-4xl leading-tight text-pine accent-gold">О враче</h2>
            <p className="mt-6 max-w-2xl text-lg leading-8 text-ink/75"><strong>Гурьянова Валентина Андреевна</strong> — врач-невролог высшей категории, рефлексотерапевт. Окончила 1-й МГМУ им. И. М. Сеченова в 1977 году.</p>
            <p className="mt-4 max-w-2xl leading-7 text-ink/65">На консультации врач последовательно разбирает жалобы, историю заболевания и результаты обследований — без спешки и непонятной терминологии.</p>
            <ul className="mt-8 grid gap-x-8 gap-y-4 sm:grid-cols-2">
              {facts.map((fact, i) => (
                <li key={fact} className="border-t border-pine/15 pt-3 text-sm font-medium leading-6 text-pine transition-all duration-300 hover:pl-2" style={{ transitionDelay: `${i * 0.05}s` }}>
                  {fact}
                </li>
              ))}
            </ul>
          </div>
          <div className="relative md:translate-y-8">
            <div className="absolute -left-4 -top-4 h-full w-full border border-gold/50 transition-all duration-500 hover:-left-3 hover:-top-3" />
            <Image src="/images/doctor-hero.jpg" alt="Гурьянова Валентина Андреевна в кабинете" width={800} height={450} className="relative h-auto w-full object-contain" />
          </div>
        </div>
      </section>
    </Reveal>
  );
}
