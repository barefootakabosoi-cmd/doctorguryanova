export const dynamic = "force-dynamic";
export const runtime = "nodejs";

import { NextResponse } from "next/server";

export async function GET() {
  const configured = !!(process.env.GIGACHAT_CLIENT_ID && process.env.GIGACHAT_CLIENT_SECRET);
  return NextResponse.json({
    configured,
    generationEnabled: false,
    message: configured
      ? "GigaChat credentials настроены. Генерация медицинского контента отключена."
      : "GigaChat не настроен. Генерация медицинского контента отключена.",
  });
}
