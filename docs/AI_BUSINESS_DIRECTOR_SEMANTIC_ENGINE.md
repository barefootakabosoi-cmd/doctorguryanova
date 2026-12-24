# AI Business Director — SEO Semantic Engine

## Purpose

The portable SEO Semantic Engine converts keyword observations into structured,
explainable research artifacts. It is provider-agnostic and can be reused by
different tenants and Domain Packs.

## Initial capabilities

- Normalize and deduplicate provider keyword rows without summing duplicate
  search-volume observations.
- Classify intent as transactional, commercial, informational, navigational,
  mixed, or unknown.
- Create deterministic lexical clusters with an explicit similarity threshold.
- Map keywords to candidate pages using transparent token overlap.
- Detect possible keyword cannibalization when multiple pages have similar
  relevance scores.
- Preserve source provenance and observed demand for every cluster.

## Important limitations

The first implementation is a deterministic lexical baseline, not a complete
Russian-language search engine. It does not perform morphological analysis,
entity resolution, embeddings, SERP feature extraction, competitor crawling,
or provider-specific demand normalization. Similarity scores are heuristic
signals and must not be presented as search-engine ranking probabilities.

Before production recommendations, enrich it with language-aware embeddings
and SERP evidence, then evaluate precision/recall on a human-reviewed sample.
Keep source, observation time, country, language, and collection method attached
to every metric. Do not compare raw volume across providers without calibration.

## Execution and approvals

This package is read-only. It does not modify websites or publish content.
Optimization recommendations must become explicit BusinessProposals and then
BusinessActions. Any page, metadata, link, or sitemap mutation must pass the
core Permission Engine, tenant execution kill switch, owner approval policy,
budget controls when applicable, and append-only audit. Medical claims and
medical educational copy for the clinic pilot require doctor review and approval;
the semantic engine must never generate or publish medical advice.

## Planned follow-up

1. Search provider adapters: Yandex Wordstat, Yandex Webmaster, Google Search
   Console, and approved SERP/competitor data sources.
2. SERP-aware clustering and Russian morphology/lemmatization.
3. URL inventory and crawl adapter with canonical/indexability signals.
4. Proposal generation with evidence, assumptions, forecast range, risks,
   confidence, budget, time horizon, and measurable success criteria.
5. Controlled on-page action adapters with dry-run diffs, owner approval, and
   post-change verification.
