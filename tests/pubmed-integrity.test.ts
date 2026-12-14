import { describe, it, expect } from "vitest";
import { parseArticlesXml } from "../src/lib/pubmed";

// Симулируем XML от PubMed с двумя разными статьями
const mockXml = `<?xml version="1.0"?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation>
      <PMID Version="1">33821446</PMID>
      <Article>
        <ArticleTitle>Non-pharmacological Approaches for Management of Insomnia.</ArticleTitle>
        <Abstract>
          <AbstractText>Insomnia is a prevalent sleep problem associated with negative health outcomes.</AbstractText>
        </Abstract>
        <Journal>
          <Title>Neurotherapeutics</Title>
        </Journal>
        <PublicationTypeList>
          <PublicationType>Review</PublicationType>
          <PublicationType>Systematic Review</PublicationType>
        </PublicationTypeList>
      </Article>
      <DateCompleted><Year>2021</Year><Month>01</Month></DateCompleted>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">33821446</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
  <PubmedArticle>
    <MedlineCitation>
      <PMID Version="1">31927422</PMID>
      <Article>
        <ArticleTitle>Pharmacological Treatment of Sleep Disorders.</ArticleTitle>
        <Abstract>
          <AbstractText>Pharmacological interventions for sleep disorders include benzodiazepines and melatonin agonists.</AbstractText>
        </Abstract>
        <Journal>
          <Title>Sleep Medicine Reviews</Title>
        </Journal>
        <PublicationTypeList>
          <PublicationType>Randomized Controlled Trial</PublicationType>
        </PublicationTypeList>
      </Article>
      <DateCompleted><Year>2020</Year><Month>01</Month></DateCompleted>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">31927422</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;

describe("buildTrustedSearchQuery", () => {
  it("appends the trusted-design [pt] filter once, verbatim", async () => {
    const { buildTrustedSearchQuery } = await import("../src/lib/pubmed");
    const q = buildTrustedSearchQuery("chronic fatigue syndrome treatment");
    expect(q).toContain("chronic fatigue syndrome treatment AND (");
    expect(q).toContain("randomized controlled trial[pt]");
    expect(q).toContain("systematic review[pt]");
    expect(q).toContain("meta-analysis[pt]");
    expect(q).toContain("practice guideline[pt]");
    // exactly one filter block
    expect(q.split("AND (").length - 1).toBe(1);
  });
});

describe("PubMed Source Integrity", () => {
  it("maps official PublicationType labels to server source types", () => {
    const articles = parseArticlesXml(mockXml);
    expect(articles[0].sourceType).toBe("systematic_review");
    expect(articles[1].sourceType).toBe("rct");
  });

  it("should parse multiple articles with correct PMID-to-article mapping", () => {
    const articles = parseArticlesXml(mockXml);

    expect(articles.length).toBe(2);

    // Первая статья
    expect(articles[0].pmid).toBe("33821446");
    expect(articles[0].title).toBe("Non-pharmacological Approaches for Management of Insomnia.");
    expect(articles[0].abstract).toContain("prevalent sleep problem");
    expect(articles[0].journal).toBe("Neurotherapeutics");

    // Вторая статья — НЕ должна иметь title/abstract из первой
    expect(articles[1].pmid).toBe("31927422");
    expect(articles[1].title).toBe("Pharmacological Treatment of Sleep Disorders.");
    expect(articles[1].abstract).toContain("benzodiazepines");
    expect(articles[1].journal).toBe("Sleep Medicine Reviews");

    // Проверяем, что URL корректные
    expect(articles[0].url).toBe("https://pubmed.ncbi.nlm.nih.gov/33821446/");
    expect(articles[1].url).toBe("https://pubmed.ncbi.nlm.nih.gov/31927422/");
  });

  it("should handle empty XML gracefully", () => {
    const articles = parseArticlesXml("");
    expect(articles.length).toBe(0);
  });

  it("should handle XML with no PubmedArticle blocks", () => {
    const articles = parseArticlesXml("<xml>no articles here</xml>");
    expect(articles.length).toBe(0);
  });

  it("does not create stub records for PMIDs missing from XML", () => {
    // XML содержит только одну статью, но запрашиваем два PMID
    const singleXml = `<?xml version="1.0"?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation>
      <PMID Version="1">33821446</PMID>
      <Article>
        <ArticleTitle>Non-pharmacological Approaches for Management of Insomnia.</ArticleTitle>
        <Abstract>
          <AbstractText>Insomnia is a prevalent sleep problem.</AbstractText>
        </Abstract>
        <Journal>
          <Title>Neurotherapeutics</Title>
        </Journal>
      </Article>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">33821446</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;
    const articles = parseArticlesXml(singleXml);
    // Must return ONLY the real article (1), no stub for 99999999
    expect(articles.length).toBe(1);
    expect(articles[0].pmid).toBe("33821446");
    expect(articles[0].title).not.toContain("PubMed Article");
  });

  it("does not fabricate bibliographic data for malformed/corrupt entries", () => {
    const corruptXml = `<?xml version="1.0"?>
<PubmedArticleSet>
  <PubmedArticle>
    <MedlineCitation>
      <PMID Version="1">12345678</PMID>
      <Article>
        <ArticleTitle>Real study</ArticleTitle>
        <Abstract>
          <AbstractText>Real content.</AbstractText>
        </Abstract>
      </Article>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">12345678</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
  <PubmedArticle>
    <MedlineCitation>
      <PMID Version="1">87654321</PMID>
      <Article>
        <ArticleTitle/>
        <Abstract/>
      </Article>
    </MedlineCitation>
    <PubmedData>
      <ArticleIdList>
        <ArticleId IdType="pubmed">87654321</ArticleId>
      </ArticleIdList>
    </PubmedData>
  </PubmedArticle>
</PubmedArticleSet>`;
    const articles = parseArticlesXml(corruptXml);
    // Should get 2 real articles (one with empty fields), no stubs
    expect(articles.length).toBe(2);
    expect(articles[0].pmid).toBe("12345678");
    expect(articles[0].title).toBe("Real study");
    expect(articles[1].pmid).toBe("87654321");
    // Empty ArticleTitle -> parseSingleArticle returns "Без названия"
    expect(articles[1].title).toBe("Без названия");
  });
});
