// AI Recommendations API
import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { listRecommendations, updateRecommendationStatus, saveRecommendation } from "@/lib/ai-providers/storage";
import { generateRecommendations } from "@/lib/ai-providers";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function checkAuth(req: NextRequest): boolean {
  return isAdminAuthorized(req);
}

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const recs = await listRecommendations();
  return NextResponse.json({ recommendations: recs, generatedAt: new Date().toISOString() });
}

export async function POST(req: NextRequest) {
  if (!checkAuth(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json();
  const action = body.action || "generate";

  if (action === "generate") {
    const recs = await generateRecommendations();
    return NextResponse.json({ recommendations: recs, generatedAt: new Date().toISOString() });
  }

  if (action === "update-status") {
    if (!body.id || !body.status) {
      return NextResponse.json({ error: "id and status required" }, { status: 400 });
    }
    await updateRecommendationStatus(body.id, body.status, body.reason);
    return NextResponse.json({ ok: true });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
