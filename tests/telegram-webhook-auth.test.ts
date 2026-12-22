import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

function makeRequest(body: unknown, secretHeader: string | null): NextRequest {
  const headers = new Headers();
  if (secretHeader !== null) {
    headers.set("x-telegram-bot-api-secret-token", secretHeader);
  }
  return new NextRequest("https://example.com/api/telegram/webhook", {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

function callbackUpdate(
  fromId: number | undefined,
  callbackData: string,
  chatId = "-100123456"
) {
  const callback: Record<string, any> = {
    id: "cb999",
    data: callbackData,
    from: {},
    message: { chat: { id: chatId }, message_id: 42 },
  };
  if (fromId !== undefined) callback.from.id = fromId;
  return { callback_query: callback };
}

const sideEffectCalls: Record<string, boolean> = {
  redisGet: false,
  redisSet: false,
  redisDel: false,
  publishPost: false,
  rejectDraft: false,
  generateArticleByKeyword: false,
  sendTelegramMessage: false,
  chatCompletion: false,
  fetch: false,
};

beforeEach(() => {
  for (const key of Object.keys(sideEffectCalls)) sideEffectCalls[key] = false;
  vi.clearAllMocks();
});

const mockRedisInstance = {
  get: vi.fn(() => {
    sideEffectCalls.redisGet = true;
    return null;
  }),
  set: vi.fn(() => {
    sideEffectCalls.redisSet = true;
    return "OK";
  }),
  del: vi.fn(() => {
    sideEffectCalls.redisDel = true;
    return 1;
  }),
};

vi.mock("@upstash/redis", () => ({
  Redis: vi.fn(function () {
    return mockRedisInstance;
  }),
}));

vi.mock("@/lib/gigachat", () => ({
  chatCompletion: vi.fn(() => {
    sideEffectCalls.chatCompletion = true;
    return { choices: [{ message: { content: "Ответ ассистента" } }] };
  }),
}));

vi.mock("@/lib/content-pipeline", () => ({
  generateArticleByKeyword: vi.fn(() => {
    sideEffectCalls.generateArticleByKeyword = true;
    return { status: "no_suitable_topic" };
  }),
}));

vi.mock("@/lib/notify", () => ({
  sendTelegramMessage: vi.fn(() => {
    sideEffectCalls.sendTelegramMessage = true;
  }),
}));

vi.mock("@/lib/content-publishing", () => ({
  validateDraftId: vi.fn(() => true),
  parseRedisValue: vi.fn(() => ({
    post: { title: "Test", content: "Content", slug: "test" },
    telegramPost: null,
  })),
  sanitizePost: vi.fn((post: any) => post),
  publishPost: vi.fn(() => {
    sideEffectCalls.publishPost = true;
  }),
  formatChannelPost: vi.fn(() => ""),
}));

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn(() => ({ allowed: true, retryAfter: 0 })),
}));

globalThis.fetch = vi.fn((...args: any[]) => {
  sideEffectCalls.fetch = true;
  return Promise.resolve(new Response("ok", { status: 200 }));
}) as any;

function expectNoSideEffects() {
  for (const [name, called] of Object.entries(sideEffectCalls)) {
    expect(called, `${name} must not be called`).toBe(false);
  }
  expect(globalThis.fetch).not.toHaveBeenCalled();
}

describe("POST /api/telegram/webhook – callback authorisation", () => {
  const ORIG = process.env;

  beforeEach(() => {
    process.env = { ...ORIG };
    process.env.TELEGRAM_WEBHOOK_SECRET = "s3cr3t";
    process.env.TELEGRAM_BOT_TOKEN = "bot:token";
    process.env.TELEGRAM_ALLOWED_USER_IDS = "123";
    process.env.TELEGRAM_ALLOWED_CHAT_IDS = "-100123456";
    process.env.KV_REST_API_URL = "https://kv.example.com";
    process.env.KV_REST_API_TOKEN = "kv-token";
  });

  afterEach(() => {
    process.env = ORIG;
  });

  async function postCallback(fromId: number | undefined, action: string) {
    const req = makeRequest(callbackUpdate(fromId, action), "s3cr3t");
    const { POST } = await import(
      "../src/app/api/telegram/webhook/route"
    );
    return POST(req);
  }

  it("publish: allows authorised user", async () => {
    const res = await postCallback(123, "publish|draft-1");
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ ok: true });
  });

  it("publish: denies unauthorised user (wrong userId)", async () => {
    const res = await postCallback(999, "publish|draft-1");
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ ok: true });
    expectNoSideEffects();
  });

  it("publish: denies undefined fromId (chat-only forbidden)", async () => {
    const res = await postCallback(undefined, "publish|draft-1");
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json).toEqual({ ok: true });
    expectNoSideEffects();
  });

  it("reject: returns disabled (no side effects)", async () => {
    const res = await postCallback(123, "reject|draft-1");
    expect(res.status).toBe(200);
    expect(sideEffectCalls.redisDel).toBe(false);
  });

  it("reject: denies unauthorised user (no redis.del)", async () => {
    sideEffectCalls.redisDel = false;
    const res = await postCallback(999, "reject|draft-1");
    expect(res.status).toBe(200);
    expectNoSideEffects();
  });

  it("kwgen: returns disabled (no side effects)", async () => {
    const res = await postCallback(123, "kwgen|draft-1");
    expect(res.status).toBe(200);
    expect(sideEffectCalls.redisGet).toBe(false);
  });

  it("kwgen: denies unauthorised user (no redis ops, no generate)", async () => {
    sideEffectCalls.redisGet = false;
    sideEffectCalls.redisSet = false;
    sideEffectCalls.generateArticleByKeyword = false;
    const res = await postCallback(999, "kwgen|draft-1");
    expect(res.status).toBe(200);
    expectNoSideEffects();
  });

  it("kwgen: denies undefined fromId", async () => {
    sideEffectCalls.redisGet = false;
    sideEffectCalls.generateArticleByKeyword = false;
    const res = await postCallback(undefined, "kwgen|draft-1");
    expect(res.status).toBe(200);
    expectNoSideEffects();
  });

  it("unknown action: denies unauthorised user without side effects", async () => {
    sideEffectCalls.redisGet = false;
    sideEffectCalls.publishPost = false;
    sideEffectCalls.redisDel = false;
    sideEffectCalls.generateArticleByKeyword = false;
    const res = await postCallback(999, "unknown_action|draft-1");
    expect(res.status).toBe(200);
    expectNoSideEffects();
  });

  it("unknown action: denies undefined fromId without side effects", async () => {
    sideEffectCalls.redisGet = false;
    sideEffectCalls.publishPost = false;
    sideEffectCalls.redisDel = false;
    sideEffectCalls.generateArticleByKeyword = false;
    const res = await postCallback(undefined, "unknown_action|draft-1");
    expect(res.status).toBe(200);
    expectNoSideEffects();
  });

  it("unknown action: returns disabled for authorised user", async () => {
    const res = await postCallback(123, "unknown_action|draft-1");
    expect(res.status).toBe(200);
    // All callback actions are disabled - answerCallbackQuery is called
    expect(sideEffectCalls.fetch).toBe(true);
  });

  it("patient message: sends only organisational reply, no GigaChat", async () => {
    const body = {
      message: {
        from: { id: 999, is_bot: false, first_name: "Test" },
        chat: { id: 999, type: "private" },
        text: "Здравствуйте, болит спина",
        message_id: 1,
        date: Math.floor(Date.now() / 1000),
      },
    };
    const req = makeRequest(body, "s3cr3t");
    const { POST } = await import(
      "../src/app/api/telegram/webhook/route"
    );
    const res = await POST(req);
    expect(res.status).toBe(200);
    // sendTelegramMessage is called with organisational reply
    expect(sideEffectCalls.sendTelegramMessage).toBe(true);
    // chatCompletion must NOT be called — no medical advice from bot
    expect(sideEffectCalls.chatCompletion).toBe(false);
  });

  it("blocks callbacks in preview before secret verification and side effects", async () => {
    process.env.VERCEL_ENV = "preview";
    const req = makeRequest(callbackUpdate(123, "publish|draft-1"), null);
    const { POST } = await import("../src/app/api/telegram/webhook/route");

    const res = await POST(req);

    expect(res.status).toBe(503);
    expectNoSideEffects();
  });
});
