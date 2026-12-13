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

  it("rejects the entire user list when it mixes valid and malformed IDs", () => {
    process.env.TELEGRAM_ALLOWED_USER_IDS = "123abc,456";
    expect(isAllowedUser(123)).toBe(false);
    expect(isAllowedUser(456)).toBe(false);
  });

  it("rejects the entire chat list when it mixes valid and malformed IDs", () => {
    process.env.TELEGRAM_ALLOWED_CHAT_IDS = "-100111,invalid,-100222";
    expect(isAllowedChat(-100111)).toBe(false);
    expect(isAllowedChat(-100222)).toBe(false);
  });

  it("rejects a chat list containing only malformed IDs", () => {
    process.env.TELEGRAM_ALLOWED_CHAT_IDS = "invalid,also-invalid";
    expect(isAllowedChat(-100111)).toBe(false);
  });
});

describe("isCallbackActionAllowed", () => {
  const ORIG = process.env;

  beforeEach(() => {
    process.env = { ...ORIG };
  });

  afterEach(() => {
    process.env = ORIG;
  });

  describe("when user list is empty", () => {
    it("returns false regardless of chat match (fail-closed)", () => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "-100456";
      expect(isCallbackActionAllowed(123, -100456)).toBe(false);
    });

    it("returns false when both lists are empty", () => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "";
      expect(isCallbackActionAllowed(123, -100456)).toBe(false);
    });

    it("returns false for a whitespace-only user list", () => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "   ";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "-100456";
      expect(isCallbackActionAllowed(123, -100456)).toBe(false);
    });
  });

  describe("when an allowlist contains malformed entries", () => {
    it("denies every user when the user list mixes valid and invalid IDs", () => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "123,invalid,456";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "-100456";
      expect(isCallbackActionAllowed(123, -100456)).toBe(false);
      expect(isCallbackActionAllowed(456, -100456)).toBe(false);
    });

    it("denies access when the user list contains only invalid IDs", () => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "invalid,also-invalid";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "-100456";
      expect(isCallbackActionAllowed(123, -100456)).toBe(false);
    });

    it("denies every chat when the chat list mixes valid and invalid IDs", () => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "123";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "-100456,invalid,-100789";
      expect(isCallbackActionAllowed(123, -100456)).toBe(false);
      expect(isCallbackActionAllowed(123, -100789)).toBe(false);
    });

    it("denies access when a non-empty user list has a trailing separator", () => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "123,";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "";
      expect(isCallbackActionAllowed(123, -100456)).toBe(false);
    });
  });

  describe("when user list is non-empty and chat list is empty", () => {
    it("allows by user id alone (chat list not restrictive)", () => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "123";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "";
      expect(isCallbackActionAllowed(123, undefined)).toBe(true);
    });

    it("denies user not in list even when chat list is empty", () => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "123";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "";
      expect(isCallbackActionAllowed(999, undefined)).toBe(false);
    });

    it("denies undefined fromId (chat-only forbidden)", () => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "123";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "";
      expect(isCallbackActionAllowed(undefined, undefined)).toBe(false);
    });
  });

  describe("when both lists are non-empty", () => {
    beforeEach(() => {
      process.env.TELEGRAM_ALLOWED_USER_IDS = "123";
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "-100456";
    });

    it("allows when user matches and chat matches", () => {
      expect(isCallbackActionAllowed(123, -100456)).toBe(true);
    });

    it("allows when user matches and chat matches (string chatId)", () => {
      expect(isCallbackActionAllowed(123, "-100456")).toBe(true);
    });

    it("denies when user matches but chat does not match", () => {
      expect(isCallbackActionAllowed(123, -100999)).toBe(false);
    });

    it("denies when a non-empty chat list contains no valid IDs", () => {
      process.env.TELEGRAM_ALLOWED_CHAT_IDS = "not-a-chat-id";
      expect(isCallbackActionAllowed(123, -100456)).toBe(false);
    });

    it("denies when user matches but chat is undefined", () => {
      expect(isCallbackActionAllowed(123, undefined)).toBe(false);
    });

    it("denies when user does not match even if chat matches", () => {
      expect(isCallbackActionAllowed(999, -100456)).toBe(false);
    });

    it("denies undefined fromId (chat-only forbidden)", () => {
      expect(isCallbackActionAllowed(undefined, -100456)).toBe(false);
    });

    it("denies undefined fromId (string chatId)", () => {
      expect(isCallbackActionAllowed(undefined, "-100456")).toBe(false);
    });

    it("denies when both inputs are undefined", () => {
      expect(isCallbackActionAllowed(undefined, undefined)).toBe(false);
    });
  });
});
