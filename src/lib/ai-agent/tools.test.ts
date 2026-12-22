import { describe, expect, it } from "vitest";
import { AI_AGENT_TOOLS, parseAgentToolDecision, validateAgentToolInput } from "./tools";

describe("AI Marketing Director tool registry", () => {
  it("exposes only the explicitly allowlisted tools", () => {
    expect(AI_AGENT_TOOLS.map((tool) => tool.name)).toEqual([
      "get_marketing_overview",
      "run_seo_audit",
      "get_conversion_summary",
      "create_internal_task",
      "create_technical_proposal",
    ]);
  });

  it("classifies analytics as read-only and task creation as internal", () => {
    expect(AI_AGENT_TOOLS.slice(0, 3).every((tool) => tool.risk === "read_only")).toBe(true);
    expect(AI_AGENT_TOOLS[3].risk).toBe("internal");
    expect(AI_AGENT_TOOLS[4].risk).toBe("internal");
  });

  it("rejects unexpected arguments for analytics tools", () => {
    const overview = AI_AGENT_TOOLS.find((tool) => tool.name === "get_marketing_overview")!;
    expect(overview.inputSchema.safeParse({ period: "30d", command: "rm -rf" }).success).toBe(false);
    expect(overview.inputSchema.safeParse({ period: "30d" }).success).toBe(true);
    expect(overview.inputSchema.safeParse({ period: "365d" }).success).toBe(false);
  });

  it("requires bounded fields for internal task creation", () => {
    const task = AI_AGENT_TOOLS.find((tool) => tool.name === "create_internal_task")!;
    expect(task.inputSchema.safeParse({
      title: "Проверить SEO",
      description: "Проверить технические ошибки.",
      rationale: "Есть данные аудита.",
    }).success).toBe(true);
    expect(task.inputSchema.safeParse({
      title: "",
      description: "Описание",
      rationale: "Основание",
    }).success).toBe(false);
    expect(task.inputSchema.safeParse({
      title: "Задача",
      description: "Описание",
      rationale: "Основание",
      risk: "financial",
    }).success).toBe(false);
  });
  
  it("accepts only scoped technical proposal drafts", () => {
    const proposal = AI_AGENT_TOOLS.find((tool) => tool.name === "create_technical_proposal")!;
    const valid = {
      title: "Улучшить технические метаданные",
      description: "Проверить техническую разметку страницы.",
      rationale: "SEO-аудит обнаружил проблему.",
      category: "technical_seo",
      targetPath: "src/app/layout.tsx",
      changeSummary: "Подготовить предложение по canonical и метаданным.",
      expectedImpact: "Гипотеза: устранение технической неоднозначности.",
      evidence: ["SEO audit: canonical issue"],
    };
    expect(proposal.inputSchema.safeParse(valid).success).toBe(true);
    expect(proposal.inputSchema.safeParse({ ...valid, targetPath: "../../package.json" }).success).toBe(false);
    expect(proposal.inputSchema.safeParse({ ...valid, category: "medical_copy" }).success).toBe(false);
    expect(() => validateAgentToolInput("create_technical_proposal", { ...valid, targetPath: "src/app/page.tsx" })).toThrow();
    expect(() => validateAgentToolInput("create_technical_proposal", { ...valid, targetPath: "src/lib/marketing/" })).toThrow();
  });

  it("accepts only a strict final answer or registered-tool decision envelope", () => {
    expect(parseAgentToolDecision(JSON.stringify({
      type: "tool_call",
      toolName: "run_seo_audit",
      arguments: { period: "30d" },
    }))).toEqual({
      type: "tool_call",
      toolName: "run_seo_audit",
      arguments: { period: "30d" },
    });
    expect(parseAgentToolDecision(JSON.stringify({
      type: "tool_call",
      toolName: "unknown_tool",
      arguments: {},
    }))).toBeNull();
    expect(parseAgentToolDecision("not json")).toBeNull();
  });
});
