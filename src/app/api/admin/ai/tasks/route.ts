/**
 * Admin API for AI Marketing Director task proposals and approvals.
 * This endpoint manages workflow state only; it does not execute actions.
 */
import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthorized } from "@/lib/admin-auth";
import {
  createAgentTask,
  listAgentTasks,
  getAgentTask,
  listAgentTaskAudit,
  transitionAgentTask,
} from "@/lib/ai-agent/storage";
import type { AgentTaskRisk } from "@/lib/ai-agent/types";
import { checkMedicalContent } from "@/lib/ai-providers/medical-filter";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const RISKS: AgentTaskRisk[] = ["read_only", "internal", "external", "financial", "medical_content"];

function authorized(req: NextRequest): boolean {
  return isAdminAuthorized(req);
}

export async function GET(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const taskId = new URL(req.url).searchParams.get("taskId");
  if (taskId) {
    const task = await getAgentTask(taskId);
    if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });
    const audit = await listAgentTaskAudit(taskId);
    return NextResponse.json({ task, audit });
  }

  const tasks = await listAgentTasks();
  return NextResponse.json({ tasks, executionEnabled: false });
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (typeof body.risk !== "string" || !RISKS.includes(body.risk as AgentTaskRisk)) {
    return NextResponse.json({ error: "Invalid risk category" }, { status: 400 });
  }
  if (body.risk === "medical_content") {
    return NextResponse.json({
      error: "AI tasks for writing, editing, structuring or publishing medical content are prohibited.",
    }, { status: 403 });
  }

  // Task records must never become a side channel for patient information.
  for (const field of ["title", "description", "rationale"] as const) {
    if (typeof body[field] === "string" && checkMedicalContent(body[field] as string).blocked) {
      return NextResponse.json({
        error: "Task text appears to contain personal medical information and cannot be stored.",
        blocked: true,
      }, { status: 403 });
    }
  }

  try {
    const risk = body.risk as AgentTaskRisk;
    const requiresApproval = risk === "external" || risk === "financial";
    const task = await createAgentTask({
      title: body.title as string,
      description: body.description as string,
      rationale: body.rationale as string,
      risk,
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

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  if (typeof body.taskId !== "string" || !body.taskId) {
    return NextResponse.json({ error: "taskId required" }, { status: 400 });
  }
  if (body.action !== "approve" && body.action !== "cancel") {
    return NextResponse.json({ error: "Only approve and cancel actions are supported" }, { status: 400 });
  }

  try {
    const task = await transitionAgentTask({
      taskId: body.taskId,
      to: body.action === "approve" ? "approved" : "cancelled",
      actor: "admin",
      actorLabel: "authenticated-admin",
      summary: typeof body.note === "string" ? body.note : undefined,
    });
    return NextResponse.json({ task, executionEnabled: false });
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : "Could not update task",
    }, { status: 400 });
  }
}
