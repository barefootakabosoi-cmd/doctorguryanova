import { describe, expect, it } from "vitest";
import { createBookingRequest, listBookingRequests, resolvePaymentStatus, updateBookingRequestStatus } from "../src/lib/request-store";

function fakeRedis() {
  const store = new Map<string, unknown>();
  return {
    store,
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: unknown) => { store.set(key, value); return "OK"; },
    scan: async (cursor: string | number) => {
      if (String(cursor) !== "0") return ["0", []] as [string, string[]];
      return ["0", [...store.keys()].filter((key) => key.startsWith("request:details:"))] as [string, string[]];
    },
    mget: async (...keys: string[]) => keys.map((key) => store.get(key) ?? null),
    lrange: async (key: string) => {
      const value = store.get(key);
      return Array.isArray(value) ? value as string[] : [];
    },
  };
}

const input = {
  id: "RQ-123e4567-e89b-42d3-a456-426614174000",
  serviceId: "nevro",
  date: "2027-01-12",
  time: "10:00",
  name: "Пациент",
  phone: "+79991234567",
  email: "patient@example.com",
  reason: "Головные боли",
  complaints: "Беспокоят головные боли в течение месяца",
};

describe("booking request store", () => {
  it("stores, lists and updates a request without a booking slot", async () => {
    const redis = fakeRedis();
    await createBookingRequest(redis, input);
    expect(redis.store.has("booking:2027-01-12:10:00")).toBe(false);

    const listed = await listBookingRequests(redis);
    expect(listed).toHaveLength(1);
    expect(listed[0].status).toBe("new");

    const updated = await updateBookingRequestStatus(redis, input.id, "contacted");
    expect(updated?.status).toBe("contacted");
    expect(updated?.createdAt).toBe(listed[0].createdAt);
    expect(updated?.statusHistory).toHaveLength(2);
    expect(updated?.statusHistory?.[0].status).toBe("new");
    expect(updated?.statusHistory?.[1].status).toBe("contacted");

    const completed = await updateBookingRequestStatus(redis, input.id, "completed");
    expect(completed?.status).toBe("completed");
    expect(completed?.statusHistory).toHaveLength(3);
    const noShow = await updateBookingRequestStatus(redis, input.id, "no_show");
    expect(noShow?.status).toBe("no_show");
    expect(noShow?.statusHistory).toHaveLength(4);
  });

  it("ignores malformed Redis values", async () => {
    const redis = fakeRedis();
    redis.store.set("request:details:RQ-bad", "{");
    expect(await listBookingRequests(redis)).toEqual([]);
  });

  it("shows the actual payment state for an online booking", async () => {
    const redis = fakeRedis();
    const bookingId = "NM-123e4567-e89b-42d3-a456-426614174000";
    await createBookingRequest(redis, { ...input, id: bookingId });
    expect((await listBookingRequests(redis))[0]).toMatchObject({ kind: "booking", paymentStatus: "pending" });

    redis.store.set(`paid:${bookingId}`, JSON.stringify({ status: "completed", paidAt: "2027-01-01T10:00:00.000Z" }));
    expect((await listBookingRequests(redis))[0]).toMatchObject({ paymentStatus: "paid", paymentUpdatedAt: "2027-01-01T10:00:00.000Z" });

    redis.store.set(`booking:payment-events:${bookingId}`, [JSON.stringify({ type: "payment.succeeded", paymentId: "payment-1", amount: "3500.00", currency: "RUB", timestamp: "2027-01-01T10:00:00.000Z" })]);
    expect((await listBookingRequests(redis))[0].paymentEvents).toHaveLength(1);

    redis.store.set(`paid:${bookingId}`, JSON.stringify({ status: "refunded", refundedAt: "2027-01-02T10:00:00.000Z" }));
    expect((await listBookingRequests(redis))[0]).toMatchObject({ paymentStatus: "refunded" });
  });

  it("does not report a cancelled payment as paid", () => {
    expect(resolvePaymentStatus(null, "payment-id").paymentStatus).toBe("cancelled");
    expect(resolvePaymentStatus(JSON.stringify({ status: "completed" }), "payment-id").paymentStatus).toBe("paid");
  });
});
