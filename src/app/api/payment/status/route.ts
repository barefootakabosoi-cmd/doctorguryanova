import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { verifyAccessToken } from "@/lib/booking-security";
import { buildJitsiLink, isPaidPaymentValue, parseJitsiValue, isPaymentCancelled, parsePaymentState } from "@/lib/payment-webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
});

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const bookingId = url.searchParams.get("bookingId");
  const accessToken = url.searchParams.get("accessToken");

  if (!bookingId || !bookingId.startsWith("NM-")) {
    return NextResponse.json({ error: "Invalid bookingId" }, { status: 400 });
  }

  if (!accessToken) {
    return NextResponse.json({ error: "Access token required" }, { status: 400 });
  }

  if (!process.env.KV_REST_API_URL) {
    return NextResponse.json({ error: "KV not configured" }, { status: 503 });
  }

  const valid = await verifyAccessToken(redis, bookingId, accessToken);
  if (!valid) {
    return NextResponse.json({ error: "Invalid access token" }, { status: 403 });
  }

  if (await isPaymentCancelled(redis, bookingId)) {
    return NextResponse.json({ status: "cancelled" });
  }

  const paidValue = await redis.get(`paid:${bookingId}`);
  const isPaid = isPaidPaymentValue(paidValue);
  if (isPaid) {
    const state = parsePaymentState(paidValue);
    if (state?.status === "refunded") {
      return NextResponse.json({ status: "refunded" });
    }
    const raw = await redis.get(`jitsi:${bookingId}`);
    const room = raw ? parseJitsiValue(raw) : "";
    const jitsiLink = room ? buildJitsiLink(room) : null;
    return NextResponse.json({ status: "paid", jitsiLink });
  }

  return NextResponse.json({ status: "pending" });
}
