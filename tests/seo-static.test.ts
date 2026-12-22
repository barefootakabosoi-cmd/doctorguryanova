import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import { resolve } from "path";

function readSource(relativePath: string): string {
  return readFileSync(resolve(__dirname, "../src", relativePath), "utf-8");
}

// ── Self-canonical ──────────────────────────────────────────────────────────

const STATIC_PAGES = [
  { file: "app/page.tsx", path: "/" },
  { file: "app/nevrologiya/page.tsx", path: "/nevrologiya" },
  { file: "app/refleksoterapiya/page.tsx", path: "/refleksoterapiya" },
  { file: "app/integrativnaya-meditsina/page.tsx", path: "/integrativnaya-meditsina" },
  { file: "app/nutritsiologiya/page.tsx", path: "/nutritsiologiya" },
  { file: "app/kompleksnaya-konsultatsiya/page.tsx", path: "/kompleksnaya-konsultatsiya" },
];

describe("self-canonical", () => {
  for (const { file, path } of STATIC_PAGES) {
    it(`${path} → canonical: "${path}"`, () => {
      const src = readSource(file);
      expect(src).toContain(`canonical: "${path}"`);
    });
  }
});

// ── OG: type + url ─────────────────────────────────────────────────────────

describe("openGraph — type + url на каждой static page", () => {
  for (const { file, path } of STATIC_PAGES) {
    it(`${path} → openGraph.type и openGraph.url`, () => {
      const src = readSource(file);
      expect(src).toContain('type: "website"');
      expect(src).toContain(`url: "${path}"`);
    });
  }
});

describe("openGraph — явное изображение на дочерних страницах", () => {
  for (const file of [
    "app/nevrologiya/page.tsx",
    "app/refleksoterapiya/page.tsx",
    "app/integrativnaya-meditsina/page.tsx",
    "app/nutritsiologiya/page.tsx",
    "app/kompleksnaya-konsultatsiya/page.tsx",
    "app/blog/page.tsx",
    "app/blog/[slug]/page.tsx",
    "app/privacy/page.tsx",
    "app/requisites/page.tsx",
  ]) {
    it(`${file} задаёт /opengraph-image`, () => {
      expect(readSource(file)).toContain('url: "/opengraph-image"');
    });
  }
});

// ── Title без дублирующегося brand в page.tsx ──────────────────────────────

describe("title — без дублирования brand (brand только в layout)", () => {
  for (const { file } of STATIC_PAGES) {
    it(`${file} — title не содержит "Доктор"`, () => {
      const src = readSource(file);
      // Извлекаем значение title из metadata
      const match = src.match(/title:\s*"([^"]+)"/);
      if (match) {
        expect(match[1]).not.toMatch(/доктор/i);
      }
      // Если title не задан (главная использует default layout) — пропускаем
    });
  }
});

// ── Giрудотерапия: без "лечение пиявками" в title ──────────────────────────

describe("integrativnaya-meditsina — noindex", () => {
  it("title не содержит '(лечение пиявками)'", () => {
    const src = readSource("app/integrativnaya-meditsina/page.tsx");
    expect(src).not.toContain("лечение пиявками");
  });
  it("hero h1 не содержит 'лечением медицинскими пиявками'", () => {
    const src = readSource("app/integrativnaya-meditsina/page.tsx");
    expect(src).not.toContain("лечением медицинскими пиявками");
  });
  it("первый параграф не содержит 'лечебное применение'", () => {
    const src = readSource("app/integrativnaya-meditsina/page.tsx");
    expect(src).not.toContain("лечебное применение");
  });
});

// ── Неврология: без "лечение" и "экспертное медицинское заключение" ─────────

describe("nevrologiya — информационно-консультационный разбор", () => {
  it("metadata.description не содержит 'Лечение головных болей'", () => {
    const src = readSource("app/nevrologiya/page.tsx");
    expect(src).not.toContain("Лечение головных болей");
  });
  it("текст не содержит 'экспертное медицинское заключение'", () => {
    const src = readSource("app/nevrologiya/page.tsx");
    expect(src).not.toContain("экспертное медицинское заключение");
  });
  it("текст содержит 'информационно-консультационный разбор'", () => {
    const src = readSource("app/nevrologiya/page.tsx");
    expect(src).toContain("информационно-консультационный разбор");
  });
  it("текст содержит ограничение онлайн-формата", () => {
    const src = readSource("app/nevrologiya/page.tsx");
    expect(src).toContain("не заменяет очный осмотр");
    expect(src).toContain("не предполагает постановку окончательного диагноза");
  });
});

// ── Sitemap: static pages без lastModified ──────────────────────────────────

describe("sitemap — static pages не имеют lastModified", () => {
  const sitemapSrc = readSource("app/sitemap.ts");

  const staticEntries = [
    "url: `${baseUrl}/`,",
    "url: `${baseUrl}/blog`,",
    "url: `${baseUrl}/privacy`,",
    "url: `${baseUrl}/requisites`,",
    "url: `${baseUrl}/nevrologiya`,",
    "url: `${baseUrl}/refleksoterapiya`,",
    "url: `${baseUrl}/integrativnaya-meditsina`,",
    "url: `${baseUrl}/nutritsiologiya`,",
    "url: `${baseUrl}/kompleksnaya-konsultatsiya`,",
  ];

  for (const entry of staticEntries) {
    it(`${entry.replace("url: ", "").replace(",", "")} — нет lastModified`, () => {
      // Найти позицию этой записи и проверить, что на следующих строках нет lastModified до следующего url
      const idx = sitemapSrc.indexOf(entry);
      expect(idx).toBeGreaterThanOrEqual(0);
      const afterEntry = sitemapSrc.slice(idx + entry.length);
      // Если следующий url есть — берём до него, иначе до конца
      const nextUrlIdx = afterEntry.search(/url:\s*`\$\{baseUrl\}/);
      const block = nextUrlIdx > 0 ? afterEntry.slice(0, nextUrlIdx) : afterEntry;
      expect(block).not.toContain("lastModified");
    });
  }

  it("blog pages — lastModified присутствует (из post.updatedAt)", () => {
    expect(sitemapSrc).toContain("lastModified: new Date(post.updatedAt)");
  });
});

// ── robots.txt ─────────────────────────────────────────────────────────────

describe("robots.txt", () => {
  it("содержит корректные директивы", () => {
    const content = readSource("../public/robots.txt");
    expect(content).toContain("User-agent: *");
    expect(content).toContain("Disallow: /admin");
    expect(content).toContain("Disallow: /api/");
    expect(content).toContain("Sitemap:");
  });
});

// ── ServiceCta — price из services.ts без хардкода ─────────────────────────

describe("ServiceCta — цена из services.ts", () => {
  it("компонент импортирует getService из lib/services", () => {
    const src = readSource("components/ServiceCta.tsx");
    expect(src).toContain('getService');
    expect(src).toContain('from "@/lib/services"');
  });
  it("цена форматируется locale-зависимо", () => {
    const src = readSource("components/ServiceCta.tsx");
    expect(src).toContain("toLocaleString");
    expect(src).toContain("price");
  });
  it("страницы передают serviceId в ServiceCta", () => {
    for (const { file } of STATIC_PAGES) {
      if (file === "app/page.tsx") continue; // главная не сервисная
      const src = readSource(file);
      expect(src).toMatch(/serviceId="/);
    }
  });
});
