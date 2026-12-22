import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";
import Reveal from "@/components/Reveal";

export const metadata: Metadata = {
  title: "Комплексная консультация",
  description: "Расширенный приём с разбором всех направлений: неврология, интегративная медицина, нутрициология. Индивидуальный план.",
  alternates: { canonical: "/kompleksnaya-konsultatsiya" },
  openGraph: {
    title: "Комплексная консультация",
    description: "Расширенный приём с разбором всех направлений и индивидуальным планом.",
    type: "website", url: "/kompleksnaya-konsultatsiya", siteName: "Доктор Гурьянова", locale: "ru_RU",
    images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
  },
};

export const dynamic = "force-dynamic";

export default function KompleksnayaPage() {
  return (
    <>
      <Navbar />
      <main className="bg-white">
        <header className="border-b border-pine/10 bg-porcelain">
          <div className="mx-auto max-w-7xl px-6 py-16 md:py-20">
            <div className="max-w-4xl">
              <p className="mb-4 text-sm font-semibold text-spruce">Расширенный формат</p>
              <h1 className="font-serif text-4xl leading-tight text-pine sm:text-5xl">Комплексная консультация</h1>
              <p className="mt-5 max-w-2xl text-lg leading-8 text-ink/65">
                Расширенный формат приёма для тех, кто хочет разобрать своё здоровье комплексно: неврологический статус,
                образ жизни, питание и профилактику — в рамках одной консультации.
              </p>
            </div>
          </div>
        </header>
        <div className="mx-auto max-w-4xl px-6 py-14">
          <Reveal>
            <article className="prose prose-lg prose-slate max-w-none prose-headings:font-serif prose-headings:text-pine prose-p:leading-8">
              <div dangerouslySetInnerHTML={{ __html: '<p>Комплексная консультация — наиболее полный формат приёма. Врач рассматривает все аспекты здоровья: неврологический статус, образ жизни, питание, психоэмоциональное состояние. Такой подход позволяет получить целостную картину и составить индивидуальный план действий.</p><h2>Когда стоит выбрать комплексную консультацию</h2><ul><li><strong>Если вас беспокоят несколько симптомов одновременно</strong> — слабость, боли, нарушения сна, снижение энергии.</li><li><strong>Если стандартные обследования не дают полной картины</strong>.</li><li><strong>Для профилактической оценки здоровья</strong> — особенно после 40 лет.</li><li><strong>Если вы хотите получить единую стратегию</strong>, а не разрозненные рекомендации разных специалистов.</li></ul><h2>Что входит в комплексную консультацию</h2><p>Приём длится дольше стандартного. Врач проводит развёрнутый сбор анамнеза, анализирует жалобы, образ жизни, рацион, результаты обследований. По итогам вы получаете целостное представление о своём состоянии и конкретные рекомендации по каждому направлению.</p>' }} />
            </article>
          </Reveal>
          <Reveal>
            <ServiceCta title="Записаться на комплексную консультацию" serviceId="complex" />
          </Reveal>
          <Reveal>
            <ServiceFaq serviceName="Комплексной консультации" />
          </Reveal>
        </div>
      </main>
      <Footer />
    </>
  );
}
