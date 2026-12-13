import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createEditorialItem, updateEditorialStatus } from "@/lib/marketing/content";
import { previewGuard } from "@/lib/preview-guard";
import type { EditorialItem } from "@/lib/marketing/types";

export const dynamic = "force-dynamic";

const dateRegex = /^\d{4}-\d{2}-\d{2}$/;

const createSchema = z.object({
  topic: z.string().min(1).max(500),
  plannedDate: z.string().regex(dateRegex, "plannedDate должна быть в формате YYYY-MM-DD"),
  status: z.enum(["planned", "draft", "review", "published"]).default("planned"),
  notes: z.string().max(2000).optional(),
  draftId: z.string().max(200).optional(),
});

// POST — создать элемент редакционного плана (без публикации)
export async function POST(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;

  try {
    if (!process.env.KV_REST_API_URL) {
      return NextResponse.json({ error: "Redis not configured — editorial plan unavailable" }, { status: 503 });
    }

    const json = await req.json();
    const parsed = createSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message || "Invalid input" }, { status: 400 });
    }

    const item: EditorialItem = {
      id: `ed-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      topic: parsed.data.topic,
      plannedDate: parsed.data.plannedDate,
      status: parsed.data.status,
      notes: parsed.data.notes,
      draftId: parsed.data.draftId,
    };

    const created = await createEditorialItem(item);
    return NextResponse.json(created, { status: 201 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

// PATCH — изменить статус элемента
export async function PATCH(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;

  try {
    if (!process.env.KV_REST_API_URL) {
      return NextResponse.json({ error: "Redis not configured — editorial plan unavailable" }, { status: 503 });
    }

    const json = await req.json();
    const { id, status } = json as { id?: string; status?: string };
    if (!id || !status) {
      return NextResponse.json({ error: "id and status are required" }, { status: 400 });
    }
    if (!["planned", "draft", "review", "published"].includes(status)) {
      return NextResponse.json({ error: "Invalid status" }, { status: 400 });
    }

    const item = await updateEditorialStatus(id, status as EditorialItem["status"]);
    if (!item) return NextResponse.json({ error: "Editorial item not found" }, { status: 404 });
    return NextResponse.json(item);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Internal error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
