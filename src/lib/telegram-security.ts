import type { NextRequest } from "next/server";

export function verifyWebhookSecret(req: NextRequest): boolean {
  const secret = process.env.TELEGRAM_WEBHOOK_SECRET;
  if (!secret) return false;
  const header = req.headers.get("x-telegram-bot-api-secret-token") || "";
  return header === secret;
}

function parseIdList(env: string | undefined): number[] | null {
  if (!env?.trim()) return [];
  const items = env.split(",").map((s) => s.trim());
  if (items.some((s) => !/^-?\d+$/.test(s))) return null;
  const ids = items.map(Number);
  return ids.every(Number.isSafeInteger) ? ids : null;
}

export function isAllowedUser(fromId: number | undefined): boolean {
  if (fromId === undefined) return false;
  const ids = parseIdList(process.env.TELEGRAM_ALLOWED_USER_IDS);
  return ids !== null && ids.length > 0 && ids.includes(fromId);
}

export function isAllowedChat(chatId: number | string | undefined): boolean {
  if (chatId === undefined) return false;
  const numId = typeof chatId === "string" ? Number(chatId) : chatId;
  if (!Number.isInteger(numId)) return false;
  const ids = parseIdList(process.env.TELEGRAM_ALLOWED_CHAT_IDS);
  return ids !== null && ids.length > 0 && ids.includes(numId);
}

export function isCallbackActionAllowed(
  fromId: number | undefined,
  chatId: number | string | undefined
): boolean {
  const userIds = parseIdList(process.env.TELEGRAM_ALLOWED_USER_IDS);
  const chatIds = parseIdList(process.env.TELEGRAM_ALLOWED_CHAT_IDS);
  const hasChatRestriction = Boolean(process.env.TELEGRAM_ALLOWED_CHAT_IDS?.trim());

  if (userIds === null || userIds.length === 0) return false;

  if (fromId === undefined) return false;
  if (!userIds.includes(fromId)) return false;

  if (hasChatRestriction) {
    if (chatIds === null || chatIds.length === 0) return false;
    const numChatId = chatId !== undefined
      ? (typeof chatId === "string" ? Number(chatId) : chatId)
      : undefined;
    if (numChatId === undefined || !Number.isInteger(numChatId) || !chatIds.includes(numChatId)) {
      return false;
    }
  }

  return true;
}
