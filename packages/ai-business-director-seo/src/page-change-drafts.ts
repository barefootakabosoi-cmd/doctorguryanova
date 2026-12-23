/**
 * Safe, reviewable on-page SEO change drafts.
 *
 * This module does not write to a CMS or website. It only creates a proposed
 * diff for owner review. Publishing must be a separate BusinessAction routed
 * through the core permission/approval/verification lifecycle.
 */
export interface PageMetadataSnapshot {
  url: string;
  title: string;
  description: string;
}
export interface PageMetadataProposal {
  url: string;
  title: string;
  description: string;
  rationale: string;
  evidence: Array<{ source: string; observedAt: string; summary: string }>;
  expectedSignals: string[];
  risks: string[];
  /** True for regulated/medical properties; requires the designated expert. */
  requiresDomainExpertApproval: boolean;
}
export interface PageMetadataChangeDraft {
  status: "draft";
  changeType: "metadata";
  before: PageMetadataSnapshot;
  after: PageMetadataSnapshot;
  changedFields: Array<"title" | "description">;
  rationale: string;
  evidence: PageMetadataProposal["evidence"];
  expectedSignals: string[];
  risks: string[];
  requiredApprovals: Array<"owner" | "domain_expert">;
  publishable: false;
}
export interface MetadataDraftValidation {
  valid: boolean;
  errors: string[];
}
function isSafeLocalPath(url: string): boolean {
  return url.startsWith("/") && !url.startsWith("//") && !/[\u0000-\u0020]/.test(url) && !url.includes("\\");
}
function plainText(value: string): boolean {
  return !/[<>]/.test(value) && !/[\u0000-\u001f\u007f]/.test(value);
}
export function validatePageMetadataProposal(
  current: PageMetadataSnapshot,
  proposed: PageMetadataProposal,
): MetadataDraftValidation {
  const errors: string[] = [];
  if (!isSafeLocalPath(current.url) || !isSafeLocalPath(proposed.url) || current.url !== proposed.url) {
    errors.push("Only the same safe, relative page path may be changed.");
  }
  if (!proposed.title.trim() || proposed.title.length > 65 || !plainText(proposed.title)) {
    errors.push("Title must be plain text between 1 and 65 characters.");
  }
  if (!proposed.description.trim() || proposed.description.length > 170 || !plainText(proposed.description)) {
    errors.push("Description must be plain text between 1 and 170 characters.");
  }
  if (!proposed.rationale.trim()) errors.push("A rationale is required.");
  if (!proposed.evidence.length) errors.push("At least one evidence item is required.");
  if (proposed.evidence.some((item) => !item.source.trim() || !item.observedAt.trim() || !item.summary.trim())) {
    errors.push("Evidence items require source, timestamp and summary.");
  }
  if (!proposed.expectedSignals.length) errors.push("Expected measurement signals must be explicit.");
  if (!proposed.risks.length) errors.push("At least one risk must be documented.");
  if (current.title === proposed.title && current.description === proposed.description) {
    errors.push("The proposal does not change any metadata.");
  }
  return { valid: errors.length === 0, errors };
}
export function createPageMetadataChangeDraft(
  current: PageMetadataSnapshot,
  proposed: PageMetadataProposal,
): PageMetadataChangeDraft {
  const validation = validatePageMetadataProposal(current, proposed);
  if (!validation.valid) throw new Error("Invalid SEO metadata proposal: " + validation.errors.join(" "));
  const changedFields: PageMetadataChangeDraft["changedFields"] = [];
  if (current.title !== proposed.title) changedFields.push("title");
  if (current.description !== proposed.description) changedFields.push("description");
  return {
    status: "draft",
    changeType: "metadata",
    before: { ...current },
    after: { url: current.url, title: proposed.title, description: proposed.description },
    changedFields,
    rationale: proposed.rationale,
    evidence: proposed.evidence.map((item) => ({ ...item })),
    expectedSignals: [...proposed.expectedSignals],
    risks: [...proposed.risks],
    requiredApprovals: proposed.requiresDomainExpertApproval ? ["owner", "domain_expert"] : ["owner"],
    publishable: false,
  };
}
