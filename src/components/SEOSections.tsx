const diseases = [
  "Головные боли и мигрени",
  "Остеохондроз и боли в спине",
  "Вегето-сосудистая дистония (ВСД)",
  "Невралгия тройничного нерва",
  "Бессонница и хроническая усталость",
  "Артрозы и артриты",
];

export default function SEOSections() {
  return (
    <section className="bg-white px-6 py-20">
      <div className="mx-auto max-w-5xl">
        <h2 className="font-serif text-3xl text-pine">С какими симптомами можно обратиться</h2>
        <div className="mt-8 grid grid-cols-1 gap-x-12 md:grid-cols-2">
          {diseases.map((d, i) => (
            <div key={i} className="flex items-center gap-3 border-t border-pine/15 py-4 text-ink/75">
              <span className="h-1.5 w-1.5 rounded-full bg-gold" />
              <span>{d}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
