/**
 * Allowlisted tools for the AI Marketing Director.
 *
 * Only explicitly registered read-only analytics and low-risk internal
 * workflow tools can be dispatched here. No publishing, website mutation,
 * advertising changes, spending, or medical-content generation is exposed.
 */
import { z } from "zod";
import { getOverviewData } from "@/lib/marketing/overview";
import { getSeoData } from "@/lib/marketing/seo";
import { getConversionsData } from "@/lib/marketing/conversions";
import type { MarketingPeriod } from "@/lib/marketing/types";
import { createAgentTask } from "./storage";
import { checkMedicalContent } from "@/lib/ai-providers/medical-filter";
import { isAllowedTechnicalTargetPath } from "./code-revision";

const periodSchema = z.enum(["7d", "30d", "90d"]).default("30d");

const overviewInput = z.object({ period: periodSchema }).strict();
const seoInput = z.object({ period: periodSchema }).strict();
const conversionsInput = z.object({ period: periodSchema }).strict();
const internalTaskInput = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(2000),
  rationale: z.string().trim().min(1).max(1000),
}).strict();
const technicalProposalInput = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(2000),
  rationale: z.string().trim().min(1).max(1000),
  category: z.enum(["technical_seo", "performance", "accessibility", "analytics"]),
  targetPath: z.string().regex(/^src\/(app|components|lib)\/[a-zA-Z0-9_./-]{1,180}$/).refine(value => !value.includes("..")),
  changeSummary: z.string().trim().min(1).max(2000),
  expectedImpact: z.string().trim().min(1).max(500),
  evidence: z.array(z.string().trim().min(1).max(300)).max(5),
}).strict();

export const AI_AGENT_TOOLS = [
  {
    name: "get_marketing_overview",
    description: "Получить агрегированный обзор маркетинга и посещаемости за 7, 30 или 90 дней.",
    risk: "read_only",
    inputSchema: overviewInput,
  },
  {
    name: "run_seo_audit",
    description: "Запустить или получить кэшированный технический SEO-аудит публичных страниц сайта и поисковых данных.",
    risk: "read_only",
    inputSchema: seoInput,
  },
  {
    name: "get_conversion_summary",
    description: "Получить агрегированные показатели конверсий и UTM-атрибуции без персональных данных.",
    risk: "read_only",
    inputSchema: conversionsInput,
  },
  {
    name: "create_internal_task",
    description: "Создать внутреннюю задачу для команды. Не изменяет сайт и не запускает внешние действия.",
    risk: "internal",
    inputSchema: internalTaskInput,
  },
  {
    name: "create_technical_proposal",
    description: "Создать структурированное предложение по техническому SEO, производительности, доступности или аналитике. После отдельного согласования администратор может вручную запустить подготовку одного разрешённого файла в отдельной ветке и Draft PR; код base branch, медицинский контент и внешние системы не изменяются.",
    risk: "internal",
    inputSchema: technicalProposalInput,
  },
] as const;


const toolDecisionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("final"), content: z.string().max(12000) }).strict(),
  z.object({
    type: z.literal("tool_call"),
    toolName: z.string().min(1).max(80),
    arguments: z.unknown(),
  }).strict(),
]);

export function parseAgentToolDecision(content: string) {
  try {
    const raw = JSON.parse(content.trim());
    const parsed = toolDecisionSchema.safeParse(raw);
    if (!parsed.success) return null;
    const decision = parsed.data;
    if (decision.type === "tool_call" && !AI_AGENT_TOOLS.some((tool) => tool.name === decision.toolName)) {
      return null;
    }
    return decision;
  } catch {
    return null;
  }
}

export function getAgentToolManifest() {
  return AI_AGENT_TOOLS.map(({ name, description, risk, inputSchema }) => ({
    name,
    description,
    risk,
    inputSchema: z.toJSONSchema(inputSchema),
  }));
}

export function validateAgentToolInput(name: string, rawInput: unknown): Record<string, unknown> {
  const definition = AI_AGENT_TOOLS.find((tool) => tool.name === name);
  if (!definition) throw new Error("Инструмент не зарегистрирован.");
  const parsed = definition.inputSchema.parse(rawInput) as Record<string, unknown>;
  if (
    name === "create_technical_proposal" &&
    !isAllowedTechnicalTargetPath(
      parsed.category as "technical_seo" | "performance" | "accessibility" | "analytics",
      parsed.targetPath as string,
    )
  ) {
    throw new Error("Целевой файл не входит в разрешённую область технических изменений.");
  }
  return parsed;
}

export async function executeAgentTool(name: string, rawInput: unknown): Promise<unknown> {
  const input = validateAgentToolInput(name, rawInput);
  const period = (input.period || "30d") as MarketingPeriod;

  switch (name) {
    case "get_marketing_overview": {
      const data = await getOverviewData(period);
      return {
        period: data.period,
        sources: data.sources,
        metrics: data.metrics,
        trafficSources: data.trafficSources.slice(0, 20),
        conversions: data.conversions,
        insights: data.insights.slice(0, 10),
        geo: data.geo,
      };
    }
    case "run_seo_audit": {
      const data = await getSeoData(period);
      return {
        period: data.period,
        sources: data.sources,
        summary: {
          crawledPages: data.pages.length,
          issues: data.issues.length,
          critical: data.issues.filter((issue) => issue.severity === "critical").length,
          high: data.issues.filter((issue) => issue.severity === "high").length,
          medium: data.issues.filter((issue) => issue.severity === "medium").length,
          low: data.issues.filter((issue) => issue.severity === "low").length,
        },
        issues: data.issues.slice(0, 30),
        recommendations: data.recommendations.slice(0, 10),
      };
    }
    case "get_conversion_summary": {
      const data = await getConversionsData(period);
      return {
        period: data.period,
        sources: data.sources,
        conversions: data.conversions,
        storedRecords: data.storedRecords,
        attribution: {
          configured: data.attribution.configured,
          message: data.attribution.message,
          rows: data.attribution.rows.slice(0, 50),
        },
        notes: data.notes,
      };
    }
    case "create_internal_task": {
      const text = [input.title, input.description, input.rationale].join("\n");
      if (checkMedicalContent(text).blocked) {
        throw new Error("Текст задачи заблокирован фильтром персональных медицинских данных.");
      }
      return createAgentTask({
        title: input.title as string,
        description: input.description as string,
        rationale: input.rationale as string,
        risk: "internal",
        createdBy: "ai",
        status: "proposed",
      });
    }
    case "create_technical_proposal": {
      const text = [input.title, input.description, input.rationale, input.changeSummary, input.expectedImpact,
        ...(input.evidence as string[])].join("\n");
      if (checkMedicalContent(text).blocked) {
        throw new Error("Текст технического предложения заблокирован фильтром персональных медицинских данных.");
      }
      return createAgentTask({
        title: input.title as string,
        description: input.description as string,
        rationale: input.rationale as string,
        risk: "internal",
        createdBy: "ai",
        status: "awaiting_approval",
        proposal: {
          category: input.category as "technical_seo" | "performance" | "accessibility" | "analytics",
          targetPath: input.targetPath as string,
          changeSummary: input.changeSummary as string,
          expectedImpact: input.expectedImpact as string,
          evidence: input.evidence as string[],
        },
      });
    }
    default:
      throw new Error("Инструмент не зарегистрирован.");
  }
}
