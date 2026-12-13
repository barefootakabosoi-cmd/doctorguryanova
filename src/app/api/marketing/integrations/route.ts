import { NextResponse } from "next/server";
import { previewGuard } from "@/lib/preview-guard";
import { getIntegrationsData } from "@/lib/marketing/integrations";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const data = await getIntegrationsData();
    return NextResponse.json(data);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
