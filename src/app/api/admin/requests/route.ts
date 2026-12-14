import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { z } from "zod";
import { listBookingRequests, REQUEST_STATUSES, updateBookingRequestStatus } from "@/lib/request-store";

export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
});

const updateSchema = z.object({
  id: z.string().regex(/^(?:RQ|NM)-[a-f0-9-]+$/),
  status: z.enum(REQUEST_STATUSES),
});

function unavailable() {
  return NextResponse.json({ error: "Хранилище не настроено" }, { status: 503 });
}

export async function GET() {
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return unavailable();
  try {
    const requests = await listBookingRequests(redis);
    return NextResponse.json({ requests });
  } catch {
    return NextResponse.json({ error: "Не удалось загрузить обращения" }, { status: 503 });
  }
}

export async function PUT(request: NextRequest) {
  if (!process.env.KV_REST_API_URL || !process.env.KV_REST_API_TOKEN) return unavailable();
  try {
    const parsed = updateSchema.safeParse(await request.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
    }
    const updated = await updateBookingRequestStatus(redis, parsed.data.id, parsed.data.status);
    if (!updated) return NextResponse.json({ error: "Обращение не найдено" }, { status: 404 });
    return NextResponse.json({ request: updated });
  } catch {
    return NextResponse.json({ error: "Не удалось обновить обращение" }, { status: 503 });
  }
}
