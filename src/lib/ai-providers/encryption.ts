// Server-side encryption for API keys and secrets.
// Uses AES-256-GCM with a key derived from ADMIN_API_SECRET.
// Never exposes plaintext secrets to the client.

const ALGORITHM = "aes-256-gcm";
const KEY_LENGTH = 32; // 256 bits
const IV_LENGTH = 16;  // 128 bits
const TAG_LENGTH = 16; // 128 bits

function getEncryptionKey(): Buffer {
  const secret = process.env.ADMIN_API_SECRET;
  if (!secret) {
    throw new Error("ENCRYPTION_KEY_NOT_CONFIGURED");
  }
  // Derive a 256-bit key from the secret
  const crypto = require("crypto");
  return crypto.scryptSync(secret, "ai-provider-salt", KEY_LENGTH);
}

export function encrypt(plaintext: string): string {
  const crypto = require("crypto");
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(plaintext, "utf8", "hex");
  encrypted += cipher.final("hex");
  const authTag = cipher.getAuthTag().toString("hex");

  // Store iv:authTag:ciphertext
  return `${iv.toString("hex")}:${authTag}:${encrypted}`;
}

export function decrypt(encrypted: string): string {
  const crypto = require("crypto");
  const key = getEncryptionKey();

  const parts = encrypted.split(":");
  if (parts.length !== 3) {
    throw new Error("Invalid encrypted format");
  }

  const iv = Buffer.from(parts[0], "hex");
  const authTag = Buffer.from(parts[1], "hex");
  const ciphertext = parts[2];

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(ciphertext, "hex", "utf8");
  decrypted += decipher.final("utf8");
  return decrypted;
}

export function isEncryptionAvailable(): boolean {
  return !!process.env.ADMIN_API_SECRET;
}
