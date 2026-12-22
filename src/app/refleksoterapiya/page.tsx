import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";
import Reveal from "@/components/Reveal";

export const metadata: Metadata = {
  title: "Рефлексотерапия (иглоукалывание)",
  description: "Консультация рефлексотерапевта с 49-летним стажем. Показания к иглоукалыванию, обучение точечному массажу.",
  alternates: { canonical: "/refleksoterapiya" },
  openGraph: {
    title: "Рефлексотерапия (иглоукалывание)",
    description: "Консультация рефлексотерапевта с 49-летним стажем.",
    type: "website", url: "/refleksoterapiya", siteName: "Доктор Гурьянова", locale: "ru_RU",
    images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
  },
};

export const dynamic = "force-dynamic";

export default function Page() {
  return (
    <>
      <Navbar />
      <main className="bg-white">
        <header className="border-b border-pine/10 bg-porcelain">
          <div className="mx-auto grid max-w-7xl gap-10 px-6 py-16 md:grid-cols-[1.2fr_.8fr] md:items-end md:py-20">
            <div>
              <p className="mb-4 text-sm font-semibold text-spruce">Иглоукалывание и акупрессура</p>
              <h1 className="max-w-2xl font-serif text-4xl leading-tight text-pine sm:text-5xl">Рефлексотерапия</h1>
              <p className="mt-5 max-w-xl text-lg leading-8 text-ink/65">Индивидуальная оценка показаний и понятные рекомендации опытного врача.</p>
            </div>
            <div className="border-l-2 border-gold pl-5 text-sm leading-7 text-ink/65">
              Обучение безопасным приёмам<br />Видеоконсультация в браузере<br />49 лет клинической практики
            </div>
          </div>
        </header>
        <div className="mx-auto max-w-4xl px-6 py-14">
          <Reveal>
            <article className="prose prose-lg prose-slate max-w-none prose-headings:font-serif prose-headings:text-pine prose-p:leading-8">
              <div dangerouslySetInnerHTML={{ __html: '<p>Рефлексотерапия — метод, основанный на воздействии на биологически активные точки тела. На онлайн-консультации врач оценивает показания, рассказывает о возможностях метода и обучает безопасным приёмам точечного массажа для самостоятельного применения.</p><p class="text-sm text-ink/50">Важно: рефлексотерапия — медицинская процедура, которая проводится очно в лицензированном учреждении. В онлайн-формате проводится информационно-консультационная беседа и обучение.</p><h2>Когда может быть полезна консультация рефлексотерапевта</h2><ul><li><strong>Болевые синдромы</strong> — головные боли, боли в спине и шее.</li><li><strong>Функциональные расстройства нервной системы</strong>.</li><li><strong>Нарушения сна</strong>.</li><li><strong>Состояния хронической усталости</strong>.</li><li><strong>Профилактика обострений хронических заболеваний</strong>.</li></ul><h2>Как проходит консультация</h2><p>Врач собирает анамнез, изучает историю болезни и текущие симптомы, оценивает возможные показания к рефлексотерапии. После консультации вы получите рекомендации по методу и, при необходимости, обучение приёмам самомассажа.</p>' }} />
            </article>
          </Reveal>
          <Reveal>
            <ServiceCta title="Обсудить возможность рефлексотерапии" serviceId="reflex" />
          </Reveal>
          <Reveal>
            <ServiceFaq serviceName="Рефлексотерапии" />
          </Reveal>
        </div>
      </main>
      <Footer />
    </>
  );
}
