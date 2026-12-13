import { highFrequencyKeywords, keywordClusters, faqKeywords } from "@/lib/seo-keywords";

export interface ControlQueryGroup {
  category: string;
  queries: string[];
}

/**
 * Контрольные запросы для GEO-мониторинга.
 * Основаны на реальных услугах и SEO-ключевых словах сайта.
 * Никаких выдуманных запросов.
 */
export const controlQueryGroups: ControlQueryGroup[] = [
  {
    category: "Высокочастотные",
    queries: highFrequencyKeywords,
  },
  {
    category: "Симптомы и состояния",
    queries: [
      ...new Set(
        keywordClusters
          .filter((c) =>
            ["мигрень у женщин", "остеохондроз шейного отдела", "головокружение причины", "бессонница лечение"].includes(
              c.primary,
            ),
          )
          .flatMap((c) => [c.primary, ...c.secondary]),
      ),
    ],
  },
  {
    category: "Методы лечения",
    queries: [
      ...new Set(
        keywordClusters
          .filter((c) =>
            ["гирудотерапия", "рефлексотерапия", "мануальная терапия"].includes(c.primary),
          )
          .flatMap((c) => [c.primary, ...c.secondary]),
      ),
    ],
  },
  {
    category: "Микро-запросы (FAQ)",
    queries: faqKeywords.slice(0, 10),
  },
];

export function getAllControlQueries(): string[] {
  return controlQueryGroups.flatMap((g) => g.queries);
}
