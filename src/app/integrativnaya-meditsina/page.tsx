import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";

export const metadata: Metadata = {
  title: "Интегративная и превентивная медицина",
  description: "Комплексный подход к здоровью: образ жизни, питание, профилактика. Консультация врача интегративной медицины онлайн.",
  alternates: { canonical: "/integrativnaya-meditsina" },
  openGraph: { title: "Интегративная и превентивная медицина", description: "Комплексный подход к здоровью: образ жизни, питание, профилактика.", type: "website", url: "/integrativnaya-meditsina", siteName: "Доктор Гурьянова", locale: "ru_RU", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
};

export const dynamic = "force-dynamic";

export default function IntegrativnayaPage() {
  return (
    <>
      <Navbar />
      <main className="mx-auto max-w-3xl px-6 py-16 sm:py-20">
        <article>
          <header>
            <h1 className="font-serif text-4xl leading-tight text-pine sm:text-5xl">Интегративная и превентивная медицина</h1>
            <p className="mt-5 text-lg leading-8 text-ink/65">
              Интегративный подход объединяет лучшие достижения классической медицины с доказанными методами немедикаментозной коррекции. 
              Цель — не просто устранить симптом, а понять его первопричину и укрепить ресурсы организма.
            </p>
          </header>

          <div className="mt-10 space-y-6 text-base leading-7 text-ink/75">
            <h2 className="font-serif text-2xl text-pine">Когда имеет смысл консультация</h2>
            <ul className="list-disc pl-6 space-y-2">
              <li>Хроническая усталость и снижение работоспособности</li>
              <li>Частые респираторные инфекции, сниженный иммунитет</li>
              <li>Функциональные расстройства, не укладывающиеся в один диагноз</li>
              <li>Желание разобраться в образе жизни, питании и профилактике</li>
              <li>Поиск немедикаментозных методов поддержки при хронических состояниях</li>
            </ul>

            <h2 className="font-serif text-2xl text-pine">Что входит в консультацию</h2>
            <p>На приёме врач анализирует образ жизни, рацион, физическую активность, стрессовые факторы и имеющиеся диагнозы. 
            По результатам составляются индивидуальные рекомендации, направленные на укрепление здоровья и снижение рисков.</p>
          </div>

          <ServiceCta title="Записаться на консультацию" serviceId="integrative" />
          <ServiceFaq serviceName="Интегративной и превентивной медицины" />
        </article>
      </main>
      <Footer />
    </>
  );
}
