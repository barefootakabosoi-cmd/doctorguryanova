import { describe, it, expect, vi, beforeEach } from "vitest";
import { auditPage, clearAuditCache } from "../src/lib/geo/geo-audit";

const mockSafeFetch = vi.hoisted(() => vi.fn());

vi.mock("@/lib/marketing/seo", () => ({
  safeFetch: mockSafeFetch,
}));

const BASE_URL = "https://doctorguryanova.ru";
const URL = "/nevrologiya";

const htmlWithAllSignals = `<!DOCTYPE html>
<html>
<head>
  <meta name="author" content="Dr. Guryanova">
  <meta itemprop="datePublished" content="2026-01-15">
  <script type="application/ld+json">{"@context":"https://schema.org"}</script>
</head>
<body>
  <h1>Лечение неврологических заболеваний</h1>
  <p>Симптомы и методы лечения в клинике доктора Гурьяновой.</p>
  <a href="https://pubmed.ncbi.nlm.nih.gov/12345">PubMed</a>
</body>
</html>`;

const htmlMinimal = "<html><body><p>Hello</p></body></html>";

describe("auditPage (safeFetch)", () => {
  beforeEach(() => {
    clearAuditCache();
    mockSafeFetch.mockReset();
  });

  it("returns ok audit with parsed signals on successful HTML", async () => {
    mockSafeFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: htmlWithAllSignals,
      headers: { "content-type": "text/html" },
    });

    const result = await auditPage(URL, BASE_URL);

    expect(result).toEqual({
      url: URL,
      status: "ok",
      hasClearAnswer: true,
      hasAuthor: true,
      hasDates: true,
      hasSources: true,
      hasStructuredData: true,
      issues: [],
    });
    expect(mockSafeFetch).toHaveBeenCalledOnce();
    expect(mockSafeFetch).toHaveBeenCalledWith(
      `${BASE_URL}${URL}`,
      10_000,
    );
  });

  it("parses missing signals correctly", async () => {
    mockSafeFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: htmlMinimal,
      headers: { "content-type": "text/html" },
    });

    const result = await auditPage(URL, BASE_URL);

    expect(result).toEqual({
      url: URL,
      status: "ok",
      hasClearAnswer: false,
      hasAuthor: false,
      hasDates: false,
      hasSources: false,
      hasStructuredData: false,
      issues: [
        "Страница не содержит чёткого ответа на целевой запрос (не найдены заголовки h1-h3 с ключевыми словами)",
        "Отсутствует мета-тег author",
        "Не найдены даты публикации/обновления",
        "Не найдены ссылки на научные источники (PubMed, DOI и др.)",
        "Отсутствует JSON-LD структурированные данные",
      ],
    });
  });

  it("returns error audit on HTTP error (404)", async () => {
    mockSafeFetch.mockResolvedValue({
      ok: false,
      status: 404,
      text: "Not Found",
      headers: {},
    });

    const result = await auditPage(URL, BASE_URL);

    expect(result).toEqual({
      url: URL,
      status: "error",
      hasClearAnswer: null,
      hasAuthor: null,
      hasDates: null,
      hasSources: null,
      hasStructuredData: null,
      issues: ["HTTP 404"],
    });
  });

  it("returns error audit on HTTP error (500)", async () => {
    mockSafeFetch.mockResolvedValue({
      ok: false,
      status: 500,
      text: "Server Error",
      headers: {},
    });

    const result = await auditPage(URL, BASE_URL);

    expect(result).toEqual({
      url: URL,
      status: "error",
      hasClearAnswer: null,
      hasAuthor: null,
      hasDates: null,
      hasSources: null,
      hasStructuredData: null,
      issues: ["HTTP 500"],
    });
  });

  it("returns error audit on timeout error", async () => {
    mockSafeFetch.mockResolvedValue({
      ok: false,
      status: 0,
      text: "",
      headers: {},
      error: "Timeout",
    });

    const result = await auditPage(URL, BASE_URL);

    expect(result).toEqual({
      url: URL,
      status: "error",
      hasClearAnswer: null,
      hasAuthor: null,
      hasDates: null,
      hasSources: null,
      hasStructuredData: null,
      issues: ["Ошибка загрузки: Timeout"],
    });
  });

  it("returns error audit on body-limit error", async () => {
    mockSafeFetch.mockResolvedValue({
      ok: false,
      status: 0,
      text: "",
      headers: {},
      error: "Content-Length 9999999 exceeds 5242880",
    });

    const result = await auditPage(URL, BASE_URL);

    expect(result).toEqual({
      url: URL,
      status: "error",
      hasClearAnswer: null,
      hasAuthor: null,
      hasDates: null,
      hasSources: null,
      hasStructuredData: null,
      issues: ["Ошибка загрузки: Content-Length 9999999 exceeds 5242880"],
    });
  });

  it("returns error audit on DNS/security error", async () => {
    mockSafeFetch.mockResolvedValue({
      ok: false,
      status: 0,
      text: "",
      headers: {},
      error: "DNS resolution failed",
    });

    const result = await auditPage(URL, BASE_URL);

    expect(result).toEqual({
      url: URL,
      status: "error",
      hasClearAnswer: null,
      hasAuthor: null,
      hasDates: null,
      hasSources: null,
      hasStructuredData: null,
      issues: ["Ошибка загрузки: DNS resolution failed"],
    });
  });

  it("uses cache on repeated call", async () => {
    mockSafeFetch.mockResolvedValueOnce({
      ok: true,
      status: 200,
      text: htmlMinimal,
      headers: { "content-type": "text/html" },
    });

    const first = await auditPage(URL, BASE_URL);
    const second = await auditPage(URL, BASE_URL, { cacheTtlMs: 5000 });

    expect(first).toEqual(second);
    expect(mockSafeFetch).toHaveBeenCalledTimes(1);
  });

 it("does not call global fetch directly", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    mockSafeFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: "<html></html>",
      headers: { "content-type": "text/html" },
    });

    await auditPage(URL, BASE_URL);

    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it("passes custom timeoutMs to safeFetch", async () => {
    mockSafeFetch.mockResolvedValue({
      ok: true,
      status: 200,
      text: "<html></html>",
      headers: { "content-type": "text/html" },
    });

    await auditPage(URL, BASE_URL, { timeoutMs: 5000 });

    expect(mockSafeFetch).toHaveBeenCalledWith(
      `${BASE_URL}${URL}`,
      5000,
    );
  });
});
