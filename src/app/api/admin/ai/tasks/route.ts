/**
 * Admin API for AI Marketing Director task proposals and approvals.
 * This endpoint manages workflow state only; it does not execute actions.
 */
import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { z } from "zod";
import { isAdminAuthorized } from "@/lib/admin-auth";
import {
  createAgentTask,
  listAgentTasks,
  getAgentTask,
  listAgentTaskAudit,
  transitionAgentTask,
} from "@/lib/ai-agent/storage";
import { checkMedicalContent } from "@/lib/ai-providers/medical-filter";
import { isGitHubCodeIntegrationConfigured } from "@/lib/ai-agent/github-pr";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const createTaskSchema = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().trim().min(1).max(2000),
  rationale: z.string().trim().min(1).max(1000),
  risk: z.enum(["read_only", "internal", "external", "financial"]),
}).strict();

const updateTaskSchema = z.object({
  taskId: z.string().regex(/^agent-task-[a-f0-9-]{36}$/i),
  action: z.enum(["approve", "cancel"]),
  note: z.string().trim().max(500).optional(),
}).strict();

function authorized(req: NextRequest): boolean {
  return isAdminAuthorized(req);
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  try {
    const search = new URL(req.url).searchParams;
    if (search.get("runs") === "1") {
      const url = process.env.KV_REST_API_URL;
      const token = process.env.KV_REST_API_TOKEN;
      if (!url || !token) {
        return NextResponse.json({ runs: [], error: "Run history storage is not configured." }, { status: 503 });
      }
      const redis = new Redis({ url, token });
      const rawRuns = await redis.lrange("ai:agent:runs", 0, 49);
      const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
      const runs = (rawRuns || []).flatMap((raw) => {
        try {
          const value = typeof raw === "string" ? JSON.parse(raw) : raw;
          if (
            !value ||
            typeof value.id !== "string" ||
            typeof value.finishedAt !== "string" ||
            !Array.isArray(value.checks) ||
            !Number.isFinite(Date.parse(value.finishedAt)) ||
            Date.parse(value.finishedAt) < cutoff
          ) return [];
          return [value];
        } catch {
          return [];
        }
      });
      return NextResponse.json({ runs, retentionDays: 90, limit: 50 });
    }

    const taskId = search.get("taskId");
    if (taskId) {
      const task = await getAgentTask(taskId);
      if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });
      const audit = await listAgentTaskAudit(taskId);
      return NextResponse.json({ task, audit, executionEnabled: false, technicalPrConfigured: isGitHubCodeIntegrationConfigured() });
    }

    const tasks = await listAgentTasks();
    return NextResponse.json({ tasks, executionEnabled: false, technicalPrConfigured: isGitHubCodeIntegrationConfigured() });
  } catch {
    return NextResponse.json({ error: "Task storage is temporarily unavailable." }, { status: 503 });
  }
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = createTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid task payload. Check required fields, lengths and risk." }, { status: 400 });
  }

  // Task records must never become a side channel for patient information.
  const text = [parsed.data.title, parsed.data.description, parsed.data.rationale].join("\n");
  if (checkMedicalContent(text).blocked) {
    return NextResponse.json({
      error: "Task text appears to contain personal medical information and cannot be stored.",
      blocked: true,
    }, { status: 403 });
  }

  try {
    const risk = parsed.data.risk;
    const requiresApproval = risk === "external" || risk === "financial";
    const task = await createAgentTask({
      ...parsed.data,
      createdBy: "admin",
      status: requiresApproval ? "awaiting_approval" : "proposed",
    });
    return NextResponse.json({ task, executionEnabled: false }, { status: 201 });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Could not create task",
    }, { status: 400 });
  }
}

export async function PATCH(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = updateTaskSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid task update. Only approve or cancel is supported." }, { status: 400 });
  }

  try {
    const task = await transitionAgentTask({
      taskId: parsed.data.taskId,
      to: parsed.data.action === "approve" ? "approved" : "cancelled",
      actor: "admin",
      actorLabel: "authenticated-admin",
      summary: parsed.data.note,
    });
    return NextResponse.json({ task, executionEnabled: false });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Could not update task",
    }, { status: 400 });
  }
}
