import type { Metadata } from "next";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import ServiceFaq from "@/components/ServiceFaq";
import ServiceCta from "@/components/ServiceCta";

export const metadata: Metadata = {
  title: "Комплексная консультация",
  description: "Расширенный приём с разбором всех направлений: неврология, интегративная медицина, нутрициология. Индивидуальный план.",
  alternates: { canonical: "/kompleksnaya-konsultatsiya" },
  openGraph: { title: "Комплексная консультация", description: "Расширенный приём с разбором всех направлений и индивидуальным планом.", type: "website", url: "/kompleksnaya-konsultatsiya", siteName: "Доктор Гурьянова", locale: "ru_RU", images: [{ url: "/opengraph-image", width: 1200, height: 630 }] },
};

export const dynamic = "force-dynamic";

export default function KompleksnayaPage() {
  return (
    <>
      <Navbar />
      <main className="mx-auto max-w-3xl px-6 py-16 sm:py-20">
        <article>
          <header>
            <h1 className="font-serif text-4xl leading-tight text-pine sm:text-5xl">Комплексная консультация</h1>
            <p className="mt-5 text-lg leading-8 text-ink/65">
              Расширенный формат приёма для тех, кто хочет разобрать своё здоровье комплексно: неврологический статус, 
              образ жизни, питание и профилактику — в рамках одной консультации.
            </p>
          </header>

          <div className="mt-10 space-y-6 text-base leading-7 text-ink/75">
            <h2 className="font-serif text-2xl text-pine">Когда подходит этот формат</h2>
            <ul className="list-disc pl-6 space-y-2">
              <li>У вас несколько жалоб, которые могут быть связаны между собой</li>
              <li>Вы хотите получить целостную картину своего здоровья</li>
              <li>Требуется разбор взаимодействия неврологических и соматических нарушений</li>
              <li>Нужен индивидуальный план диагностики и коррекции</li>
            </ul>

            <h2 className="font-serif text-2xl text-pine">Что входит</h2>
            <p>Комплексная консультация включает разбор неврологического статуса, оценку образа жизни и питания, 
            анализ имеющихся обследований и назначений. По итогам врач составляет персонализированный план дальнейших действий.</p>
          </div>

          <ServiceCta title="Записаться на комплексную консультацию" serviceId="complex" />
          <ServiceFaq serviceName="Комплексной консультации" />
        </article>
      </main>
      <Footer />
    </>
  );
}
