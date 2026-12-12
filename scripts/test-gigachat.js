#!/usr/bin/env node
require("dotenv").config({ path: ".env.local" });
const https = require("https");
const crypto = require("crypto");

function httpsRequest(options, body) {
  return new Promise((resolve, reject) => {
    const req = https.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        let parsed;
        try { parsed = JSON.parse(data); } catch { parsed = data; }
        resolve({ status: res.statusCode, data: parsed });
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

function buildOptions(base) {
  const ca = process.env.GIGACHAT_CA_CERT;
  if (ca) return { ...base, ca };
  return base;
}

const GIGACHAT_CLIENT_ID = process.env.GIGACHAT_CLIENT_ID;
const GIGACHAT_CLIENT_SECRET_RAW = process.env.GIGACHAT_CLIENT_SECRET;

if (!GIGACHAT_CLIENT_ID || !GIGACHAT_CLIENT_SECRET_RAW) {
  console.error("❌ Установи env vars: GIGACHAT_CLIENT_ID и GIGACHAT_CLIENT_SECRET");
  process.exit(1);
}

const GIGACHAT_CLIENT_SECRET = Buffer.from(GIGACHAT_CLIENT_SECRET_RAW, "base64").toString("utf8");

console.log("🤖 Тест GigaChat API...");
console.log("   Client ID:", GIGACHAT_CLIENT_ID.slice(0, 12) + "...");

async function testGigaChat() {
  try {
    console.log("\n⏳ Получение access_token...");
    const credentials = Buffer.from(`${GIGACHAT_CLIENT_SECRET}:${GIGACHAT_CLIENT_ID}`).toString("base64");
    const scope = process.env.GIGACHAT_SCOPE || "GIGACHAT_API_PERS";
    const authBody = new URLSearchParams({ scope }).toString();

    const { status: authStatus, data: authData } = await httpsRequest(
      buildOptions({
        hostname: "ngw.devices.sberbank.ru",
        port: 9443,
        path: "/api/v2/oauth",
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Accept: "application/json",
          Authorization: `Basic ${credentials}`,
          RqUID: crypto.randomUUID(),
        },
      }),
      authBody
    );

    if (authStatus !== 200) {
      throw new Error(`Auth failed: ${authStatus} ${JSON.stringify(authData)}`);
    }

    console.log("✅ Токен получен");

    console.log("\n⏳ Тестовый запрос к Chat Completions...");
    const chatPayload = JSON.stringify({
      model: "GigaChat:latest",
      messages: [
        { role: "system", content: "Ты — вежливый ассистент." },
        { role: "user", content: "Привет! Напиши одно короткое приветствие для сайта врача-невролога." },
      ],
      temperature: 0.3,
      max_tokens: 100,
    });

    const { status: chatStatus, data: chatData } = await httpsRequest(
      buildOptions({
        hostname: "gigachat.devices.sberbank.ru",
        port: 443,
        path: "/api/v1/chat/completions",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          Authorization: `Bearer ${authData.access_token}`,
          "Content-Length": Buffer.byteLength(chatPayload),
        },
      }),
      chatPayload
    );

    if (chatStatus !== 200) {
      throw new Error(`Chat failed: ${chatStatus} ${JSON.stringify(chatData)}`);
    }

    const reply = chatData.choices[0]?.message?.content;
    console.log("✅ Ответ от GigaChat получен:");
    console.log(`   "${reply}"`);
    console.log("\n=== Все тесты пройдены ===");

  } catch (error) {
    console.error("\n❌ Ошибка:", error.message);
    process.exit(1);
  }
}

testGigaChat();
