import Link from "next/link";
import Reveal from "@/components/Reveal";

export default function Reviews() {
  return (
    <Reveal>
      <section id="reviews" className="mx-auto max-w-6xl px-6 py-20 sm:py-24">
        <div className="grid gap-8 border-y border-pine/20 py-10 md:grid-cols-[1fr_auto] md:items-center">
          <div className="max-w-2xl">
            <h2 className="font-serif text-3xl leading-tight text-pine">Отзывы о работе врача</h2>
            <p className="mt-3 leading-7 text-ink/65">
              Читайте отзывы пациентов на независимой площадке DocDoc — там же можно посмотреть актуальную информацию о специалисте.
            </p>
          </div>
          <a
            href="https://docdoc.ru/doctor/Guryanova_Valentina"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center border border-pine px-6 py-3 font-semibold text-pine transition-all hover:bg-pine hover:text-white"
          >
            Открыть профиль на DocDoc
          </a>
        </div>
      </section>
    </Reveal>
  );
}
