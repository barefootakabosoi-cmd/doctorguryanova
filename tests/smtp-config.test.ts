import { describe, it, expect, vi, beforeEach } from "vitest";

const { createTransportMock } = vi.hoisted(() => ({
  createTransportMock: vi.fn(() => ({
    sendMail: vi.fn(async () => true),
  })),
}));

vi.mock("nodemailer", () => ({
  default: { createTransport: createTransportMock },
  createTransport: createTransportMock,
}));

import { sendEmail } from "../src/lib/notify";

describe("SMTP port/secure config", () => {
  beforeEach(() => {
    process.env.SMTP_HOST = "smtp.example.com";
    process.env.SMTP_USER = "user@example.com";
    process.env.SMTP_PASS = "pass";
    createTransportMock.mockClear();
  });

  it("defaults to port 465 secure=true when SMTP_PORT unset", async () => {
    delete process.env.SMTP_PORT;
    await sendEmail({ subject: "S", html: "<p>H</p>" });
    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({ port: 465, secure: true })
    );
  });

  it("port 465 sets secure=true", async () => {
    process.env.SMTP_PORT = "465";
    await sendEmail({ subject: "S", html: "<p>H</p>" });
    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({ port: 465, secure: true })
    );
  });

  it("port 587 sets secure=false", async () => {
    process.env.SMTP_PORT = "587";
    await sendEmail({ subject: "S", html: "<p>H</p>" });
    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({ port: 587, secure: false })
    );
  });

  it("port 2525 sets secure=false (non-465)", async () => {
    process.env.SMTP_PORT = "2525";
    await sendEmail({ subject: "S", html: "<p>H</p>" });
    expect(createTransportMock).toHaveBeenCalledWith(
      expect.objectContaining({ port: 2525, secure: false })
    );
  });

  it("returns false when SMTP_HOST missing", async () => {
    delete process.env.SMTP_HOST;
    const result = await sendEmail({ subject: "S", html: "<p>H</p>" });
    expect(result).toBe(false);
  });
});
