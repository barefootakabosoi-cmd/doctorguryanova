import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ⚠️ ДИСАБЛЕНО: автоматическая генерация медицинских статей запрещена.
// Врач пишет статьи самостоятельно.
export async function GET() {
  return NextResponse.json({ error: "Генерация медицинских статей отключена" }, { status: 503 });
}
