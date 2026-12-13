import { NextRequest, NextResponse } from "next/server";
import { Redis } from "@upstash/redis";
import { verifyAccessToken } from "@/lib/booking-security";
import { buildJitsiLink, isPaidPaymentValue, parseJitsiValue, isPaymentCancelled } from "@/lib/payment-webhook";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const redis = new Redis({
  url: process.env.KV_REST_API_URL || "",
  token: process.env.KV_REST_API_TOKEN || "",
});

export async function GET(req: NextRequest) {
  const bookingId = req.nextUrl.searchParams.get("bookingId");
  const accessToken = req.nextUrl.searchParams.get("accessToken");

  if (!bookingId || !bookingId.startsWith("NM-")) {
    return NextResponse.json({ error: "Invalid bookingId" }, { status: 400 });
  }

  if (!accessToken) {
    return NextResponse.json({ status: "pending" });
  }

  if (!process.env.KV_REST_API_URL) {
    return NextResponse.json({ status: "pending", error: "KV not configured" });
  }

  const valid = await verifyAccessToken(redis, bookingId, accessToken);
  if (!valid) {
    return NextResponse.json({ status: "pending" });
  }

  const paidValue = await redis.get(`paid:${bookingId}`);
  const isPaid = isPaidPaymentValue(paidValue);
  if (isPaid) {
    const raw = await redis.get(`jitsi:${bookingId}`);
    const room = raw ? parseJitsiValue(raw) : "";
    const jitsiLink = room ? buildJitsiLink(room) : null;
    return NextResponse.json({ status: "paid", jitsiLink });
  }

  if (await isPaymentCancelled(redis, bookingId)) {
    return NextResponse.json({ status: "cancelled" });
  }

  return NextResponse.json({ status: "pending" });
}
