/**
 * Authenticated endpoint for the allowlisted AI Marketing Director tools.
 * The model cannot provide executable code or arbitrary tool names.
 */
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { executeAgentTool, getAgentToolManifest } from "@/lib/ai-agent/tools";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const requestSchema = z.object({
  toolName: z.string().trim().min(1).max(80),
  input: z.unknown().optional().default({}),
}).strict();

export async function GET(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({
    tools: getAgentToolManifest(),
    executionPolicy: {
      readOnlyAndInternalOnly: true,
      externalActionsEnabled: false,
      financialActionsEnabled: false,
      publishingEnabled: false,
      websiteMutationEnabled: false,
      medicalContentEnabled: false,
    },
  });
}

export async function POST(req: NextRequest) {
  if (!isAdminAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid tool request" }, { status: 400 });
  }

  try {
    const result = await executeAgentTool(parsed.data.toolName, parsed.data.input);
    return NextResponse.json({
      toolName: parsed.data.toolName,
      result,
      executedAt: new Date().toISOString(),
      executionPolicy: "read_only_or_internal",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Tool execution failed";
    const isValidation = error instanceof z.ZodError;
    return NextResponse.json(
      { error: isValidation ? "Invalid tool input" : message },
      { status: isValidation ? 400 : 422 },
    );
  }
}
