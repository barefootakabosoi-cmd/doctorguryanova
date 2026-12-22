import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";
import Reveal from "@/components/Reveal";

export const metadata: Metadata = {
  title: "Нутрициология",
  description: "Оценка рациона, дефицитов и нутритивной поддержки. Консультация по питанию при неврологических нарушениях онлайн.",
  alternates: { canonical: "/nutritsiologiya" },
  openGraph: {
    title: "Нутрициология",
    description: "Оценка рациона, дефицитов и нутритивной поддержки при неврологических нарушениях.",
    type: "website", url: "/nutritsiologiya", siteName: "Доктор Гурьянова", locale: "ru_RU",
    images: [{ url: "/opengraph-image", width: 1200, height: 630 }],
  },
};

export const dynamic = "force-dynamic";

export default function NutritsiologiyaPage() {
  return (
    <>
      <Navbar />
      <main className="bg-white">
        <header className="border-b border-pine/10 bg-porcelain">
          <div className="mx-auto max-w-7xl px-6 py-16 md:py-20">
            <div className="max-w-4xl">
              <p className="mb-4 text-sm font-semibold text-spruce">Питание и здоровье нервной системы</p>
              <h1 className="font-serif text-4xl leading-tight text-pine sm:text-5xl">Нутрициология</h1>
              <p className="mt-5 max-w-2xl text-lg leading-8 text-ink/65">
                Питание — один из ключевых факторов, влияющих на работу нервной системы. На консультации врач оценивает рацион,
                выявляет возможные дефициты и даёт рекомендации по нутритивной поддержке.
              </p>
            </div>
          </div>
        </header>
        <div className="mx-auto max-w-4xl px-6 py-14">
          <Reveal>
            <article className="prose prose-lg prose-slate max-w-none prose-headings:font-serif prose-headings:text-pine prose-p:leading-8">
              <div dangerouslySetInnerHTML={{ __html: '<p>Нутрициология — наука о питании и его влиянии на здоровье. В рамках консультации врач анализирует ваш рацион, оценивает возможные дефициты витаминов и минералов, даёт рекомендации по коррекции питания с учётом неврологического статуса.</p><h2>Кому может быть полезна консультация нутрициолога</h2><ul><li><strong>При анемии и связанных с ней симптомах</strong> — слабость, утомляемость, снижение концентрации.</li><li><strong>При дефицитах витаминов группы B, магния, железа, витамина D</strong>.</li><li><strong>Для поддержки нервной системы при хроническом стрессе</strong>.</li><li><strong>При функциональных расстройствах пищеварения</strong>, влияющих на усвоение питательных веществ.</li></ul><h2>Как проходит консультация</h2><p>Врач собирает анамнез, анализирует ваш типичный рацион и образ жизни, изучает результаты анализов (если они есть) и даёт персонализированные рекомендации по питанию и нутритивной поддержке.</p>' }} />
            </article>
          </Reveal>
          <Reveal>
            <ServiceCta title="Разобрать рацион и возможные дефициты" serviceId="nutritio" />
          </Reveal>
          <Reveal>
            <ServiceFaq serviceName="Нутрициологии" />
          </Reveal>
        </div>
      </main>
      <Footer />
    </>
  );
}
