import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";
import Reveal from "@/components/Reveal";

export const metadata: Metadata = {
  title: "Интегративная и превентивная медицина",
  description: "Комплексный подход к здоровью: образ жизни, питание, профилактика. Консультация врача интегративной медицины онлайн.",
  alternates: { canonical: "/integrativnaya-meditsina" },
  openGraph: {
    title: "Интегративная и превентивная медицина",
    description: "Комплексный подход к здоровью: образ жизни, питание, профилактика.",
    type: "website", url: "/integrativnaya-meditsina", siteName: "Доктор Гурьянова", locale: "ru_RU",
    images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
  },
};

export const dynamic = "force-dynamic";

export default function IntegrativnayaPage() {
  return (
    <>
      <Navbar />
      <main className="bg-white">
        <header className="border-b border-pine/10 bg-porcelain">
          <div className="mx-auto max-w-7xl px-6 py-16 md:py-20">
            <div className="max-w-4xl">
              <p className="mb-4 text-sm font-semibold text-spruce">Интегративный подход</p>
              <h1 className="font-serif text-4xl leading-tight text-pine sm:text-5xl">Интегративная и превентивная медицина</h1>
              <p className="mt-5 max-w-2xl text-lg leading-8 text-ink/65">
                Интегративный подход объединяет лучшие достижения классической медицины с доказанными методами немедикаментозной коррекции.
                Цель — не просто устранить симптом, а понять его первопричину и укрепить ресурсы организма.
              </p>
            </div>
          </div>
        </header>
        <div className="mx-auto max-w-4xl px-6 py-14">
          <Reveal>
            <article className="prose prose-lg prose-slate max-w-none prose-headings:font-serif prose-headings:text-pine prose-p:leading-8">
              <div dangerouslySetInnerHTML={{ __html: '<p>В отличие от узкоспециализированного подхода, интегративная медицина рассматривает организм как единую систему. Врач анализирует неврологический статус, образ жизни, питание, психоэмоциональное состояние и факторы окружающей среды.</p><h2>Когда может быть полезен интегративный подход</h2><ul><li><strong>Хроническая усталость и снижение энергии</strong> — когда стандартные обследования не дают полной картины.</li><li><strong>Функциональные расстройства</strong> — состояния, связанные с образом жизни и питанием.</li><li><strong>Профилактика возрастных изменений</strong> — превентивные стратегии для сохранения активности.</li><li><strong>Комплексная оценка здоровья</strong> — если вы хотите получить целостное представление о своём состоянии.</li></ul><h2>Что входит в консультацию</h2><p>На приёме врач собирает развёрнутый анамнез, анализирует образ жизни и питания, оценивает результаты обследований и даёт рекомендации по коррекции выявленных нарушений.</p>' }} />
            </article>
          </Reveal>
          <Reveal>
            <ServiceCta title="Записаться на консультацию интегративной медицины" serviceId="integrative" />
          </Reveal>
          <Reveal>
            <ServiceFaq serviceName="Интегративной и превентивной медицины" />
          </Reveal>
        </div>
      </main>
      <Footer />
    </>
  );
}
