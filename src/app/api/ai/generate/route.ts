import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ⚠️ ДИСАБЛЕНО: генерация медицинского контента через ИИ запрещена.
export async function POST() {
  return NextResponse.json({ error: "Генерация медицинского контента отключена" }, { status: 503 });
}
