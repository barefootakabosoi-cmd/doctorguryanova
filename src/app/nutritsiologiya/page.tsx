import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";

export const metadata: Metadata = {
  title: "Нутрициология",
  description: "Оценка рациона, дефицитов и нутритивной поддержки. Консультация по питанию при неврологических нарушениях онлайн.",
  alternates: { canonical: "/nutritsiologiya" },
  openGraph: { title: "Нутрициология", description: "Оценка рациона, дефицитов и нутритивной поддержки при неврологических нарушениях.", type: "website", url: "/nutritsiologiya", siteName: "Доктор Гурьянова", locale: "ru_RU", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
};

export const dynamic = "force-dynamic";

export default function NutritsiologiyaPage() {
  return (
    <>
      <Navbar />
      <main className="mx-auto max-w-3xl px-6 py-16 sm:py-20">
        <article>
          <header>
            <h1 className="font-serif text-4xl leading-tight text-pine sm:text-5xl">Нутрициология</h1>
            <p className="mt-5 text-lg leading-8 text-ink/65">
              Питание — один из ключевых факторов, влияющих на работу нервной системы. На консультации врач оценивает рацион, 
              выявляет возможные дефициты и даёт рекомендации по нутритивной поддержке.
            </p>
          </header>

          <div className="mt-10 space-y-6 text-base leading-7 text-ink/75">
            <h2 className="font-serif text-2xl text-pine">С чем можно обратиться</h2>
            <ul className="list-disc pl-6 space-y-2">
              <li>Хроническая усталость, слабость, снижение энергии</li>
              <li>Анемия и подозрение на дефицитные состояния</li>
              <li>Нарушения сна на фоне несбалансированного питания</li>
              <li>Необходимость нутритивной поддержки при неврологических заболеваниях</li>
              <li>Желание оптимизировать рацион для профилактики</li>
            </ul>

            <h2 className="font-serif text-2xl text-pine">Что входит в консультацию</h2>
            <p>Врач анализирует ваш рацион, образ жизни и имеющиеся жалобы. 
            По результатам даются рекомендации по коррекции питания и, при необходимости, нутритивной поддержке. 
            Консультация не заменяет визит к диетологу, но помогает понять, как питание влияет на нервную систему.</p>
          </div>

          <ServiceCta title="Записаться на консультацию" serviceId="nutritio" />
          <ServiceFaq serviceName="Нутрициологии" />
        </article>
      </main>
      <Footer />
    </>
  );
}
