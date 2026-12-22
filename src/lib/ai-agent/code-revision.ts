import type { AgentTaskProposal } from "./types";

const MAX_SOURCE_FILE_BYTES = 50_000;

export function isAllowedTechnicalTargetPath(category: AgentTaskProposal["category"], targetPath: string): boolean {
  if (
    typeof targetPath !== "string" ||
    targetPath.length > 220 ||
    targetPath.includes("..") ||
    targetPath.startsWith("/") ||
    targetPath.includes("\\") ||
    targetPath.endsWith("/") ||
    !/^src\/[a-zA-Z0-9_./-]+\.(?:ts|tsx|js|jsx)$/.test(targetPath) ||
    /(?:admin|api|booking|payment|auth|medical|patient|doctor|service|price|integration|content|recommendation|request|appointment|contact|form)/i.test(targetPath)
  ) return false;
  if (category === "technical_seo") {
    return targetPath === "src/lib/marketing/seo.ts"
      || targetPath === "src/app/robots.ts"
      || targetPath === "src/app/sitemap.ts";
  }
  if (category === "analytics") {
    return [
      "src/lib/marketing/overview.ts",
      "src/lib/marketing/conversions.ts",
      "src/lib/marketing/metrika.ts",
      "src/lib/marketing/search-console.ts",
      "src/lib/marketing/yandex-webmaster.ts",
      "src/lib/marketing/types.ts",
    ].includes(targetPath);
  }
  if (category === "performance" || category === "accessibility") return targetPath.startsWith("src/components/");
  return false;
}

export function parseGeneratedFileContent(raw: string): string {
  let parsed: unknown;
  try { parsed = JSON.parse(raw.trim()); } catch { throw new Error("ИИ вернул невалидный JSON для изменения файла."); }
  if (!parsed || typeof parsed !== "object" || typeof (parsed as { fileContent?: unknown }).fileContent !== "string") throw new Error("ИИ не вернул содержимое целевого файла.");
  const content = (parsed as { fileContent: string }).fileContent;
  if (!content.trim() || Buffer.byteLength(content, "utf8") > MAX_SOURCE_FILE_BYTES) throw new Error("Размер подготовленного файла пуст или превышает безопасный лимит 50 КБ.");
  return content;
}

export function validateSourceFileContent(content: string): void {
  if (!content || Buffer.byteLength(content, "utf8") > MAX_SOURCE_FILE_BYTES) throw new Error("Исходный файл пуст или превышает безопасный лимит 50 КБ.");
  if (content.includes("\u0000")) throw new Error("Бинарные файлы нельзя изменять через этот механизм.");
}