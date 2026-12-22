import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// ⚠️ ДИСАБЛЕНО: автоматическая генерация статей через семантический дайджест запрещена.
// Аналитическая часть будет восстановлена позднее в безопасном виде.
export async function GET() {
  return NextResponse.json({ error: "Семантический дайджест отключен" }, { status: 503 });
}
