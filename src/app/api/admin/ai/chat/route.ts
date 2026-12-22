// AI Chat API — send message and get response with context
// Medical data filter is applied to all user messages before sending to AI provider.
import { NextRequest, NextResponse } from "next/server";
import { isAdminAuthorized } from "@/lib/admin-auth";
import { analyzeWithContext } from "@/lib/ai-providers";
import { saveSession, loadSession, listSessions, deleteSession } from "@/lib/ai-providers/storage";
import { checkMedicalContent } from "@/lib/ai-providers/medical-filter";
import type { ChatSession, ChatMessage } from "@/lib/ai-providers/types";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function checkAuth(req: NextRequest): boolean {
  return isAdminAuthorized(req);
}

export async function GET(req: NextRequest) {
  if (!checkAuth(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const sessionId = url.searchParams.get("sessionId");
  if (sessionId) {
    const session = await loadSession(sessionId);
    if (!session) return NextResponse.json({ error: "Session not found" }, { status: 404 });
    return NextResponse.json(session);
  }
  const sessions = await listSessions();
  return NextResponse.json({ sessions });
}

export async function POST(req: NextRequest) {
  if (!checkAuth(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await req.json();
  const { sessionId, message } = body;
  if (!message) return NextResponse.json({ error: "Message required" }, { status: 400 });

  // --- Medical data protection ---
  // Check user message for potential medical personal data BEFORE sending to AI provider.
  // Blocked messages are NOT saved to history and NOT sent to the external API.
  const medicalCheck = checkMedicalContent(message);
  if (medicalCheck.blocked) {
    return NextResponse.json({
      error: medicalCheck.reason || "Сообщение содержит потенциальные медицинские персональные данные. ИИ-маркетолог не обрабатывает медицинские сведения.",
      blocked: true,
      sessionId: sessionId || null,
    }, { status: 403 });
  }

  let session: ChatSession;
  if (sessionId) {
    const existing = await loadSession(sessionId);
    if (existing) {
      session = existing;
    } else {
      session = createNewSession(message);
    }
  } else {
    session = createNewSession(message);
  }

  const userMsg: ChatMessage = { role: "user", content: message, timestamp: new Date().toISOString() };
  session.messages.push(userMsg);

  const result = await analyzeWithContext(message, session.messages.slice(0, -1));

  if (result.error) {
    // Provider error — still save the user message for context
    session.updatedAt = new Date().toISOString();
    await saveSession(session);
    return NextResponse.json({ error: result.error, sessionId: session.id }, { status: 503 });
  }

  const assistantMsg: ChatMessage = { role: "assistant", content: result.content, timestamp: new Date().toISOString() };
  session.messages.push(assistantMsg);
  session.updatedAt = new Date().toISOString();
  await saveSession(session);

  return NextResponse.json({
    sessionId: session.id,
    message: assistantMsg,
    recommendations: result.recommendations || [],
  });
}

export async function DELETE(req: NextRequest) {
  if (!checkAuth(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const url = new URL(req.url);
  const sessionId = url.searchParams.get("sessionId");
  if (!sessionId) return NextResponse.json({ error: "sessionId required" }, { status: 400 });
  await deleteSession(sessionId);
  return NextResponse.json({ ok: true });
}

function createNewSession(firstMessage: string): ChatSession {
  return {
    id: `chat-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    title: firstMessage.slice(0, 80) + (firstMessage.length > 80 ? "..." : ""),
    messages: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
