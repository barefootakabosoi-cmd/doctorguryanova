import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ⚠️ ДИСАБЛЕНО: генерация медицинских статей через ИИ запрещена.
// Врач пишет статьи самостоятельно.
export async function POST() {
  return NextResponse.json({ error: "Генерация медицинских статей отключена" }, { status: 503 });
}
