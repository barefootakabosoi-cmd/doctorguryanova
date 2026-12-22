import Reveal from "./Reveal";

const steps = [
  { title: "Выберите время", text: "Укажите направление, удобную дату и свободное время." },
  { title: "Отправьте заявку", text: "Заполните короткую форму. Если потребуется онлайн-оплата, откроется защищённая страница ЮKassa." },
  { title: "Получите подтверждение", text: "Врач проверит заявку и свяжется с вами. После подтверждения записи и оплаты вы получите ссылку на встречу." },
  { title: "Встретьтесь с врачом", text: "Откройте ссылку в браузере и подготовьте результаты обследований." },
];

export default function HowItWorks() {
  return (
    <Reveal>
      <section className="bg-pine py-20 text-white sm:py-24">
        <div className="mx-auto max-w-6xl px-6">
          <div className="max-w-2xl">
            <h2 className="font-serif text-4xl text-white">От записи до встречи — четыре шага</h2>
            <p className="mt-4 leading-7 text-white/65">Весь процесс занимает несколько минут. Ссылка на видеоприём остаётся в письме.</p>
          </div>
          <div className="mt-12 grid gap-px overflow-hidden border border-white/15 bg-white/15 md:grid-cols-4">
            {steps.map((step, i) => (
              <div key={step.title} className="bg-pine p-6 lg:p-7 transition-all duration-500 hover:bg-pine/80" style={{ transitionDelay: `${i * 0.1}s` }}>
                <div className="h-px w-10 bg-gold-light mb-8" />
                <h3 className="text-lg font-semibold text-white">{step.title}</h3>
                <p className="mt-3 text-sm leading-6 text-white/65">{step.text}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </Reveal>
  );
}
