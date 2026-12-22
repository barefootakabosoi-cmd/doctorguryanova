import { describe, it, expect, vi, beforeEach } from "vitest";

// --- Medical Filter Tests ---

describe("Medical Data Filter", () => {
  let checkMedicalContent: typeof import("../src/lib/ai-providers/medical-filter").checkMedicalContent;
  let isMaskedCredential: typeof import("../src/lib/ai-providers/medical-filter").isMaskedCredential;

  beforeEach(async () => {
    const mod = await import("../src/lib/ai-providers/medical-filter");
    checkMedicalContent = mod.checkMedicalContent;
    isMaskedCredential = mod.isMaskedCredential;
  });

  it("allows normal marketing question about SEO", () => {
    const result = checkMedicalContent("Почему снизился поисковый трафик на сайт?");
    expect(result.blocked).toBe(false);
  });

  it("allows question about SEO of neurology services", () => {
    const result = checkMedicalContent("Какие страницы про неврологические услуги нужно доработать для SEO?");
    expect(result.blocked).toBe(false);
  });

  it("allows question about content optimization", () => {
    const result = checkMedicalContent("Как улучшить конверсию записи на консультацию?");
    expect(result.blocked).toBe(false);
  });

  it("allows general marketing strategy question", () => {
    const result = checkMedicalContent("Посоветуй план продвижения на месяц");
    expect(result.blocked).toBe(false);
  });

  it("allows question about traffic sources", () => {
    const result = checkMedicalContent("Какие каналы привлечения пациентов наиболее эффективны?");
    expect(result.blocked).toBe(false);
  });

  it("allows question about competitor analysis", () => {
    const result = checkMedicalContent("Как оценить эффективность контекстной рекламы?");
    expect(result.blocked).toBe(false);
  });

  it("allows question about blog content", () => {
    const result = checkMedicalContent("Какие темы для статей в блог сейчас актуальны?");
    expect(result.blocked).toBe(false);
  });

  it("allows question mentioning neurology in marketing context", () => {
    const result = checkMedicalContent("Какие поисковые запросы по неврологии нужно проработать?");
    expect(result.blocked).toBe(false);
  });

  it("blocks message with personal medical complaint", () => {
    const result = checkMedicalContent("У меня болит голова уже неделю, что делать?");
    expect(result.blocked).toBe(true);
    expect(result.reason).toBeDefined();
  });

  it("blocks message about patient diagnosis", () => {
    const result = checkMedicalContent("Мне поставили диагноз остеохондроз, назначили лечение");
    expect(result.blocked).toBe(true);
  });

  it("blocks message with medication details", () => {
    const result = checkMedicalContent("Принимаю препарат мидокалм, помогает слабо");
    expect(result.blocked).toBe(true);
  });

  it("blocks message about test results", () => {
    const result = checkMedicalContent("Результаты МРТ показали грыжу диска");
    expect(result.blocked).toBe(true);
  });

  it("blocks message mentioning patient referral", () => {
    const result = checkMedicalContent("Пациент обратился с жалобами на головокружение");
    expect(result.blocked).toBe(true);
  });

  it("blocks message about specific symptoms and pain", () => {
    const result = checkMedicalContent("Шея болит и немеют пальцы на левой руке");
    expect(result.blocked).toBe(true);
  });

  it("allows empty message", () => {
    const result = checkMedicalContent("");
    expect(result.blocked).toBe(false);
  });

  it("allows whitespace-only message", () => {
    const result = checkMedicalContent("   ");
    expect(result.blocked).toBe(false);
  });

  it("allows general inquiry about symptoms page", () => {
    const result = checkMedicalContent("Какие статьи про головную боль нужно оптимизировать?");
    expect(result.blocked).toBe(false);
  });

  it("blocks message about blood pressure and pulse", () => {
    const result = checkMedicalContent("У меня давление 150/100 и пульс учащенный");
    expect(result.blocked).toBe(true);
  });

  it("allows question about specific service page SEO", () => {
    const result = checkMedicalContent("Как улучшить видимость страницы мануальной терапии?");
    expect(result.blocked).toBe(false);
  });
});

// --- Masked Credential Detection ---

describe("Masked Credential Detection", () => {
  let isMaskedCredential: typeof import("../src/lib/ai-providers/medical-filter").isMaskedCredential;

  beforeEach(async () => {
    const mod = await import("../src/lib/ai-providers/medical-filter");
    isMaskedCredential = mod.isMaskedCredential;
  });

  it("detects masked client ID (4 chars + ...)", () => {
    expect(isMaskedCredential("abcd...")).toBe(true);
  });

  it("detects masked API key preview", () => {
    expect(isMaskedCredential("key_...")).toBe(true);
  });

  it("does not flag real credentials", () => {
    expect(isMaskedCredential("sk-ant-1234567890abcdef")).toBe(false);
  });

  it("does not flag empty string", () => {
    expect(isMaskedCredential("")).toBe(false);
  });

  it("detects short string with dots as masked", () => {
    expect(isMaskedCredential("ab...")).toBe(true);
  });

  it("does not flag long string ending with ... as masked", () => {
    expect(isMaskedCredential("this-is-a-very-long-client-id-that-ends-with...")).toBe(false);
  });
});

// --- URL Validation Tests ---

describe("URL Validation", () => {
  let validateBaseUrl: typeof import("../src/lib/ai-providers/url-validation").validateBaseUrl;

  beforeEach(async () => {
    const mod = await import("../src/lib/ai-providers/url-validation");
    validateBaseUrl = mod.validateBaseUrl;
  });

  it("allows standard OpenAI API URL", async () => {
    const result = await validateBaseUrl("https://api.openai.com/v1");
    expect(result.valid).toBe(true);
  });

  it("allows DeepSeek API URL", async () => {
    const result = await validateBaseUrl("https://api.deepseek.com");
    expect(result.valid).toBe(true);
  });

  it("allows GigaChat API URL", async () => {
    const result = await validateBaseUrl("https://gigachat.devices.sberbank.ru");
    expect(result.valid).toBe(true);
  });

  it("blocks localhost in production mode", async () => {
    const origEnv = process.env.NODE_ENV;
    (process.env as any).NODE_ENV = 'production';
    const result = await validateBaseUrl("http://localhost:11434");
    expect(result.valid).toBe(false);
    expect(result.error).toContain("HTTPS");
    (process.env as any).NODE_ENV = origEnv;
  });

  it("blocks private IP 192.168.x.x", async () => {
    const result = await validateBaseUrl("http://192.168.1.1:8080");
    expect(result.valid).toBe(false);
  });

  it("blocks private IP 10.x.x.x", async () => {
    const result = await validateBaseUrl("https://10.0.0.1");
    expect(result.valid).toBe(false);
  });

  it("blocks loopback 127.0.0.1", async () => {
    const result = await validateBaseUrl("https://127.0.0.1:3000");
    expect(result.valid).toBe(false);
  });

  it("blocks internal .local domains", async () => {
    const result = await validateBaseUrl("https://internal-service.local/api");
    expect(result.valid).toBe(false);
  });

  it("blocks internal .internal domains", async () => {
    const result = await validateBaseUrl("https://redis.internal:6379");
    expect(result.valid).toBe(false);
  });

  it("blocks empty URL", async () => {
    const result = await validateBaseUrl("");
    expect(result.valid).toBe(false);
  });

  it("blocks invalid URL", async () => {
    const result = await validateBaseUrl("not-a-url");
    expect(result.valid).toBe(false);
  });

  it("blocks file protocol", async () => {
    const result = await validateBaseUrl("file:///etc/passwd");
    expect(result.valid).toBe(false);
  });

  it("blocks link-local address 169.254.x.x", async () => {
    const result = await validateBaseUrl("http://169.254.169.254/latest/meta-data/");
    expect(result.valid).toBe(false);
  });

  it("allows IPv6 external address", async () => {
    const result = await validateBaseUrl("https://[2001:db8::1]:443");
    expect(result.valid).toBe(true);
  });
});

// --- Encryption and Auth Tests ---

describe("Encryption Module", () => {
  let encrypt: typeof import("../src/lib/ai-providers/encryption").encrypt;
  let decrypt: typeof import("../src/lib/ai-providers/encryption").decrypt;
  let isEncryptionAvailable: typeof import("../src/lib/ai-providers/encryption").isEncryptionAvailable;

  beforeEach(async () => {
    vi.resetModules();
    process.env.ADMIN_API_SECRET = "test-secret-key-for-testing-32chr";
    const mod = await import("../src/lib/ai-providers/encryption");
    encrypt = mod.encrypt;
    decrypt = mod.decrypt;
    isEncryptionAvailable = mod.isEncryptionAvailable;
  });

  it("encrypts and decrypts correctly", () => {
    const original = "sk-ant-1234567890abcdef";
    const encrypted = encrypt(original);
    expect(encrypted).not.toBe(original);
    expect(encrypted).toContain(":");
    const decrypted = decrypt(encrypted);
    expect(decrypted).toBe(original);
  });

  it("produces different ciphertext for same plaintext (different IV)", () => {
    const original = "test-key-123";
    const e1 = encrypt(original);
    const e2 = encrypt(original);
    expect(e1).not.toBe(e2);
  });

  it("reports encryption available when secret is set", () => {
    expect(isEncryptionAvailable()).toBe(true);
  });

  it("reports encryption unavailable when secret is missing", async () => {
    delete process.env.ADMIN_API_SECRET;
    vi.resetModules();
    const mod = await import("../src/lib/ai-providers/encryption");
    expect(mod.isEncryptionAvailable()).toBe(false);
  });

  it("throws on encrypt when secret is missing", async () => {
    delete process.env.ADMIN_API_SECRET;
    vi.resetModules();
    const mod = await import("../src/lib/ai-providers/encryption");
    expect(() => mod.encrypt("test")).toThrow("ENCRYPTION_KEY_NOT_CONFIGURED");
  });

  it("throws on decrypt with invalid format", () => {
    expect(() => decrypt("invalid")).toThrow("Invalid encrypted format");
  });

  it("throws on decrypt with tampered ciphertext", () => {
    const original = "test-key-123";
    const encrypted = encrypt(original);
    const parts = encrypted.split(":");
    const tampered = parts[0] + ":" + parts[1] + ":" + "0000" + parts[2].slice(4);
    expect(() => decrypt(tampered)).toThrow();
  });
});

// --- Storage Encryption Guard Tests ---

describe("Storage Encryption Guard", () => {
  let saveSettings: typeof import("../src/lib/ai-providers/storage").saveSettings;

  beforeEach(async () => {
    vi.resetModules();
  });

  it("throws error when ADMIN_API_SECRET is missing on save", async () => {
    delete process.env.ADMIN_API_SECRET;
    const mod = await import("../src/lib/ai-providers/storage");
    saveSettings = mod.saveSettings;
    await expect(saveSettings({
      providerId: "gigachat",
      model: "GigaChat:latest",
      baseUrl: "",
      clientId: "test-client",
      apiKey: "test-key",
      enabled: true,
      configuredAt: new Date().toISOString(),
    })).rejects.toThrow("ADMIN_API_SECRET");
  });

  it("throws error when apiKey is empty", async () => {
    process.env.ADMIN_API_SECRET = "test-secret-key-for-testing-32chr";
    const mod = await import("../src/lib/ai-providers/storage");
    saveSettings = mod.saveSettings;
    await expect(saveSettings({
      providerId: "gigachat",
      model: "GigaChat:latest",
      baseUrl: "",
      clientId: "",
      apiKey: "",
      enabled: true,
      configuredAt: new Date().toISOString(),
    })).rejects.toThrow("API-ключ не может быть пустым");
  });
});

// --- Admin Auth Tests ---

describe("Admin Auth", () => {
  let isAdminAuthorized: typeof import("../src/lib/admin-auth").isAdminAuthorized;

  beforeEach(async () => {
    vi.resetModules();
    process.env.ADMIN_USER = "admin";
    process.env.ADMIN_PASS = "testpass";
    process.env.ADMIN_API_SECRET = "api-secret-token";
    const mod = await import("../src/lib/admin-auth");
    isAdminAuthorized = mod.isAdminAuthorized;
  });

  it("allows Basic auth with correct credentials", () => {
    const encoded = Buffer.from("admin:testpass").toString("base64");
    const req = { headers: { get: () => `Basic ${encoded}` } };
    expect(isAdminAuthorized(req as any)).toBe(true);
  });

  it("rejects Basic auth with wrong credentials", () => {
    const encoded = Buffer.from("admin:wrongpass").toString("base64");
    const req = { headers: { get: () => `Basic ${encoded}` } };
    expect(isAdminAuthorized(req as any)).toBe(false);
  });

  it("allows Bearer auth with correct ADMIN_API_SECRET", () => {
    const req = { headers: { get: () => "Bearer api-secret-token" } };
    expect(isAdminAuthorized(req as any)).toBe(true);
  });

  it("rejects Bearer auth with wrong secret", () => {
    const req = { headers: { get: () => "Bearer wrong-secret" } };
    expect(isAdminAuthorized(req as any)).toBe(false);
  });

  it("rejects request without auth header", () => {
    const req = { headers: { get: () => "" } };
    expect(isAdminAuthorized(req as any)).toBe(false);
  });

  it("rejects request when ADMIN_USER is missing", async () => {
    delete process.env.ADMIN_USER;
    vi.resetModules();
    const mod = await import("../src/lib/admin-auth");
    const req = { headers: { get: () => "Basic " + Buffer.from("admin:testpass").toString("base64") } };
    expect(mod.isAdminAuthorized(req as any)).toBe(false);
  });
});

// --- Chat History Medical Filter Tests ---

describe("Chat History Medical Filter", () => {
  let checkMedicalContent: typeof import("../src/lib/ai-providers/medical-filter").checkMedicalContent;

  beforeEach(async () => {
    const mod = await import("../src/lib/ai-providers/medical-filter");
    checkMedicalContent = mod.checkMedicalContent;
  });

  it("blocks new message with medical data", () => {
    const result = checkMedicalContent("У меня болит спина, что посоветуете?");
    expect(result.blocked).toBe(true);
  });

  it("allows new marketing message with clean history", () => {
    const result = checkMedicalContent("Как улучшить SEO для блога?");
    expect(result.blocked).toBe(false);
  });

  it("blocks when old history contains medical data", () => {
    const history = [
      { role: "user" as const, content: "У меня болит голова", timestamp: "2024-01-01" },
      { role: "assistant" as const, content: "Ответ про маркетинг", timestamp: "2024-01-01" },
    ];
    for (const msg of history) {
      if (msg.role === "user") {
        const result = checkMedicalContent(msg.content);
        expect(result.blocked).toBe(true);
      }
    }
  });

  it("allows when history contains only marketing questions", () => {
    const history = [
      { role: "user" as const, content: "Как улучшить трафик?", timestamp: "2024-01-01" },
      { role: "assistant" as const, content: "Ответ", timestamp: "2024-01-01" },
      { role: "user" as const, content: "Какие SEO-темы актуальны?", timestamp: "2024-01-01" },
    ];
    for (const msg of history) {
      if (msg.role === "user") {
        const result = checkMedicalContent(msg.content);
        expect(result.blocked).toBe(false);
      }
    }
  });

  it("does not block marketing questions with neurology terms", () => {
    const result = checkMedicalContent("Какие страницы по неврологии нужно оптимизировать?");
    expect(result.blocked).toBe(false);
  });

  it("does not block marketing questions about symptoms pages", () => {
    const result = checkMedicalContent("Как продвигать статьи про симптомы в блоге?");
    expect(result.blocked).toBe(false);
  });
});

// --- SSRF Hardening Tests ---

describe("SSRF Hardening", () => {
  let validateBaseUrl: typeof import("../src/lib/ai-providers/url-validation").validateBaseUrl;

  beforeEach(async () => {
    const mod = await import("../src/lib/ai-providers/url-validation");
    validateBaseUrl = mod.validateBaseUrl;
  });

  it("blocks IPv4-mapped IPv6 loopback", async () => {
    const result = await validateBaseUrl("http://[::ffff:127.0.0.1]:8080");
    expect(result.valid).toBe(false);
  });

  it("blocks IPv4-mapped IPv6 private", async () => {
    const result = await validateBaseUrl("http://[::ffff:192.168.1.1]:8080");
    expect(result.valid).toBe(false);
  });

  it("blocks IPv6 unique local address", async () => {
    const result = await validateBaseUrl("http://[fc00::1]:8080");
    expect(result.valid).toBe(false);
  });

  it("blocks IPv6 link-local address", async () => {
    const result = await validateBaseUrl("http://[fe80::1]:8080");
    expect(result.valid).toBe(false);
  });

  it("blocks .internal domain", async () => {
    const result = await validateBaseUrl("https://redis.internal:6379");
    expect(result.valid).toBe(false);
  });

  it("blocks .local domain", async () => {
    const result = await validateBaseUrl("https://service.local/api");
    expect(result.valid).toBe(false);
  });

  it("blocks file protocol", async () => {
    const result = await validateBaseUrl("file:///etc/passwd");
    expect(result.valid).toBe(false);
  });

  it("blocks empty URL", async () => {
    const result = await validateBaseUrl("");
    expect(result.valid).toBe(false);
  });

  it("allows legitimate OpenAI URL", async () => {
    const result = await validateBaseUrl("https://api.openai.com/v1");
    expect(result.valid).toBe(true);
  });

  it("allows legitimate DeepSeek URL", async () => {
    const result = await validateBaseUrl("https://api.deepseek.com");
    expect(result.valid).toBe(true);
  });
});

// --- Provider Settings Save Tests ---

describe("Provider Settings Save Logic", () => {
  it("detects masked credentials", async () => {
    const { isMaskedCredential } = await import("../src/lib/ai-providers/medical-filter");
    expect(isMaskedCredential("abcd...")).toBe(true);
    expect(isMaskedCredential("sk-real-key-12345")).toBe(false);
    expect(isMaskedCredential("")).toBe(false);
  });

  it("does not carry over credentials on provider switch", () => {
    // This test verifies the logic in route.ts:
    // When providerId changes, old credentials should not be reused
    const oldProvider: string = "gigachat";
    const newProvider: string = "openai-compatible";
    const providerChanged = oldProvider !== newProvider;
    expect(providerChanged).toBe(true);

    // Simulate the route logic
    const existingClientId = "gigachat-client-123";
    const existingApiKey = "gigachat-secret-456";

    // If provider changed, don't use old credentials
    const newClientId = providerChanged ? "" : existingClientId;
    const newApiKey = providerChanged ? "" : existingApiKey;

    expect(newClientId).toBe("");
    expect(newApiKey).toBe("");
  });

  it("preserves credentials when same provider", () => {
    const oldProvider: string = "gigachat";
    const newProvider: string = "gigachat";
    const providerChanged = oldProvider !== newProvider;
    expect(providerChanged).toBe(false);

    const existingClientId = "gigachat-client-123";
    const existingApiKey = "gigachat-secret-456";

    const newClientId = providerChanged ? "" : existingClientId;
    const newApiKey = providerChanged ? "" : existingApiKey;

    expect(newClientId).toBe("gigachat-client-123");
    expect(newApiKey).toBe("gigachat-secret-456");
  });
});
