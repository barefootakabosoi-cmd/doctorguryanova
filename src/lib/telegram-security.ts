import type { NextRequest } from "next/server";

export function verifyWebhookSecret(req: NextRequest): boolean {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) return false;
  const header = req.headers.get("x-telegram-bot-api-secret-token") || "";
  return header === secret;
}

function parseIdList(env: string | undefined): number[] {
  if (!env) return [];
  return env
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^-?\d+$/.test(s))
    .map(Number);
}

export function isAllowedUser(fromId: number | undefined): boolean {
  if (fromId === undefined) return false;
  const ids = parseIdList(process.env.TELEGRAM_ALLOWED_USER_IDS);
  return ids.length > 0 && ids.includes(fromId);
}

export function isAllowedChat(chatId: number | string | undefined): boolean {
  if (chatId === undefined) return false;
  const numId = typeof chatId === "string" ? Number(chatId) : chatId;
  if (!Number.isInteger(numId)) return false;
  const ids = parseIdList(process.env.TELEGRAM_ALLOWED_CHAT_IDS);
  return ids.length > 0 && ids.includes(numId);
}

export function isCallbackActionAllowed(
  fromId: number | undefined,
  chatId: number | string | undefined
): boolean {
  const userIds = parseIdList(process.env.TELEGRAM_ALLOWED_USER_IDS);
  const chatIds = parseIdList(process.env.TELEGRAM_ALLOWED_CHAT_IDS);
  if (userIds.length === 0 && chatIds.length === 0) return false;
  if (fromId !== undefined && userIds.includes(fromId)) return true;
  const numChatId = chatId !== undefined
    ? (typeof chatId === "string" ? Number(chatId) : chatId)
    : undefined;
  if (numChatId !== undefined && Number.isInteger(numChatId) && chatIds.includes(numChatId)) return true;
  return false;
}
