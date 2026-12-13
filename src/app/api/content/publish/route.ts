import { previewGuard } from '@/lib/preview-guard';
import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { parseBody } from "@/lib/validation";
import {
  publishBodySchema,
  sanitizePost,
  publishPost,
  formatChannelPost,
} from "@/lib/content-publishing";
import { sendTelegramMessage } from "@/lib/notify";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
});

export async function POST(req: NextRequest) {
  const guard = previewGuard();
  if (guard) return guard;
  try {
    const parsedBody = await parseBody(req, publishBodySchema);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const { draftId, post: rawPost, telegramPost } = body;

    if (!process.env.KV_REST_API_URL) {
      return NextResponse.json({ error: "KV not configured" }, { status: 500 });
    }

    const post = sanitizePost(rawPost);
    await publishPost(redis, post, draftId);

    let telegramPublished: boolean | "skipped" = "skipped";
    const channelId = process.env.TELEGRAM_CHANNEL_ID;
    if (channelId && telegramPost) {
      const channelMsg = formatChannelPost(telegramPost, post.slug);
      const sent = await sendTelegramMessage(channelMsg, {
        chatId: channelId,
        disablePreview: true,
      });
      telegramPublished = sent;
    }

    return NextResponse.json({
      success: true,
      slug: post.slug,
      url: `/blog/${post.slug}`,
      telegramPublished,
    });
  } catch (error: any) {
    console.error("[publish] error:", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
