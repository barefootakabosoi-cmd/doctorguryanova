import { describe, it, expect, beforeEach, afterEach } from "vitest";
import {
  verifyWebhookSecret,
  isAllowedUser,
  isAllowedChat,
  isCallbackActionAllowed,
} from "../src/lib/telegram-security";

function mockReq(headerVal: string | null): any {
  return {
    headers: {
      get: (name: string) => (name === "x-telegram-bot-api-secret-token" ? headerVal : null),
    },
  };
}

describe("verifyWebhookSecret", () => {
  const ORIG = process.env;

  beforeEach(() => {
    process.env = { ...ORIG };
  });

  afterEach(() => {
    process.env = ORIG;
  });

  it("returns false when TELEGRAM_WEBHOOK_SECRET is not set", () => {
    delete process.env.TELEGRAM_WEBHOOK_SECRET;
    expect(verifyWebhookSecret(mockReq("s3cr3t"))).toBe(false);
  });

  it("returns true when header matches secret", () => {
    process.env.TELEGRAM_WEBHOOK_SECRET = "s3cr3t";
    expect(verifyWebhookSecret(mockReq("s3cr3t"))).toBe(true);
  });

  it("returns false when header does not match", () => {
    process.env.TELEGRAM_WEBHOOK_SECRET = "s3cr3t";
    expect(verifyWebhookSecret(mockReq("wrong"))).toBe(false);
  });

  it("returns false when header is missing", () => {
    process.env.TELEGRAM_WEBHOOK_SECRET = "s3cr3t";
    expect(verifyWebhookSecret(mockReq(null))).toBe(false);
  });
});

describe("isAllowedUser", () => {
  const ORIG = process.env;

  beforeEach(() => {
    process.env = { ...ORIG };
    process.env.TELEGRAM_ALLOWED_USER_IDS = "123,456";
  });

  afterEach(() => {
    process.env = ORIG;
  });

  it("returns true for allowed user id", () => {
    expect(isAllowedUser(123)).toBe(true);
    expect(isAllowedUser(456)).toBe(true);
  });

  it("returns false for disallowed user id", () => {
    expect(isAllowedUser(789)).toBe(false);
  });

  it("returns false for undefined", () => {
    expect(isAllowedUser(undefined)).toBe(false);
  });

  it("returns false when env is empty (fail-closed)", () => {
    process.env.TELEGRAM_ALLOWED_USER_IDS = "";
    expect(isAllowedUser(123)).toBe(false);
  });
});

describe("isAllowedChat", () => {
  const ORIG = process.env;

  beforeEach(() => {
    process.env = { ...ORIG };
    process.env.TELEGRAM_ALLOWED_CHAT_IDS = "-100111,-100222";
  });

  afterEach(() => {
    process.env = ORIG;
  });

  it("returns true for allowed chat id (number)", () => {
    expect(isAllowedChat(-100111)).toBe(true);
  });

  it("returns true for allowed chat id (string)", () => {
    expect(isAllowedChat("-100111")).toBe(true);
  });

  it("returns false for disallowed chat id", () => {
    expect(isAllowedChat(-100333)).toBe(false);
  });

  it("returns false for undefined", () => {
    expect(isAllowedChat(undefined)).toBe(false);
  });

  it("returns false when env is empty (fail-closed)", () => {
    process.env.TELEGRAM_ALLOWED_CHAT_IDS = "";
    expect(isAllowedChat(-100111)).toBe(false);
  });
  it("rejects malformed IDs like 123abc", () => {
    process.env.TELEGRAM_ALLOWED_USER_IDS = "123abc,456";
    expect(isAllowedUser(123)).toBe(false);
    expect(isAllowedUser(456)).toBe(true);
  });
});

describe("isCallbackActionAllowed", () => {
  const ORIG = process.env;

  beforeEach(() => {
    process.env = { ...ORIG };
    process.env.TELEGRAM_ALLOWED_USER_IDS = "123";
    process.env.TELEGRAM_ALLOWED_CHAT_IDS = "-100456";
  });

  afterEach(() => {
    process.env = ORIG;
  });

  it("allows by user id", () => {
    expect(isCallbackActionAllowed(123, undefined)).toBe(true);
  });

  it("allows by chat id", () => {
    expect(isCallbackActionAllowed(undefined, -100456)).toBe(true);
  });

  it("allows by chat id (string)", () => {
    expect(isCallbackActionAllowed(undefined, "-100456")).toBe(true);
  });

  it("denies when neither matches", () => {
    expect(isCallbackActionAllowed(999, -100999)).toBe(false);
  });

  it("denies when both lists are empty (fail-closed)", () => {
    process.env.TELEGRAM_ALLOWED_USER_IDS = "";
    process.env.TELEGRAM_ALLOWED_CHAT_IDS = "";
    expect(isCallbackActionAllowed(123, -100456)).toBe(false);
  });

  it("denies when both inputs are undefined", () => {
    expect(isCallbackActionAllowed(undefined, undefined)).toBe(false);
  });
});
