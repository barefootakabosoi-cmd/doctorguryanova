import { describe, expect, it } from "vitest";
import { bookingSchema, paymentCreateSchema } from "../src/lib/validation";

const booking = {
  direction: "nevro",
  date: "2027-01-12",
  time: "10:00",
  reason: "Головные боли",
  complaints: "Болит голова",
  name: "Тест",
  phone: "+7 (999) 123-45-67",
  consent: true,
};

describe("booking contact validation", () => {
  it("requires an email for confirmation and consultation link", () => {
    expect(bookingSchema.safeParse(booking).success).toBe(false);
    expect(bookingSchema.safeParse({ ...booking, email: "" }).success).toBe(false);
    expect(bookingSchema.safeParse({ ...booking, email: "patient@example.com" }).success).toBe(true);
  });

  it("requires the same patient email when creating payment", () => {
    const payment = {
      serviceId: "nevro",
      bookingId: "NM-test",
      accessToken: "token",
    };
    expect(paymentCreateSchema.safeParse(payment).success).toBe(false);
    expect(paymentCreateSchema.safeParse({ ...payment, email: "patient@example.com" }).success).toBe(true);
  });
});
