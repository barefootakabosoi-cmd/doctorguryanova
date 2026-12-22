import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { POST as booking } from "../src/app/api/booking/route";
import { POST as paymentCreate } from "../src/app/api/payment/create/route";
import { POST as paymentWebhook } from "../src/app/api/payment/webhook/route";
import { POST as telegramWebhook } from "../src/app/api/telegram/webhook/route";
import { POST as telegramSetup } from "../src/app/api/telegram/setup/route";
import { POST as telegramSetupChannel } from "../src/app/api/telegram/setup-channel/route";
import { POST as contentGenerate } from "../src/app/api/content/generate/route";
import { POST as contentPublish } from "../src/app/api/content/publish/route";
import { POST as contentCleanup } from "../src/app/api/content/cleanup/route";
import { PUT as contentDraft } from "../src/app/api/content/draft/route";
import { POST as wordstat } from "../src/app/api/marketing/wordstat/route";
import { POST as aiGenerate } from "../src/app/api/ai/generate/route";
import { GET as cronGenerate } from "../src/app/api/cron/generate/route";
import { GET as semanticDigest } from "../src/app/api/cron/semantic-digest/route";

type GuardedHandler = (request: NextRequest) => Promise<Response>;

const handlers: Array<[string, GuardedHandler]> = [
  ["booking", booking],
  ["payment create", paymentCreate],
  ["payment webhook", paymentWebhook],
  ["telegram webhook", telegramWebhook],
  ["telegram setup", telegramSetup],
  ["telegram setup channel", telegramSetupChannel],
  ["content generate", contentGenerate],
  ["content publish", contentPublish],
  ["content cleanup", contentCleanup],
  ["content draft", contentDraft],
  ["wordstat", wordstat],
  ["ai generate", aiGenerate],
  ["cron generate", cronGenerate],
  ["semantic digest", semanticDigest],
];

describe("preview route guards", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, VERCEL_ENV: "preview" };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  for (const [name, handler] of handlers) {
    it(`${name} returns 503 before processing`, async () => {
      const request = new NextRequest("https://preview.example.com/api/test", {
        method: "POST",
        body: JSON.stringify({}),
      });

      const response = await handler(request);

      expect(response.status).toBe(503);
      const text = await response.text();
      // Disabled routes return their own 503 message instead of "Preview deployment"
      const disabledRoutes = ["content generate", "cron generate", "ai generate", "semantic digest"];
      if (disabledRoutes.includes(name)) {
        expect(text).toMatch(/отключен|отключена/);
      } else {
        expect(text).toContain("Preview deployment");
      }
    });
  }
});
