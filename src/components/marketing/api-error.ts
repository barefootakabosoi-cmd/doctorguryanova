/**
 * Safely extracts an error message from a fetch Response.
 * Handles JSON, plain text, and HTML responses without throwing parse errors.
 * Never exposes raw HTML to the user.
 */
export async function extractApiError(res: Response): Promise<string> {
  const text = await res.text();

  // JSON — prefer the "error" field, fall back to status
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      const body = JSON.parse(text);
      if (typeof body?.error === "string") return body.error;
    } catch {
      // malformed JSON — fall through
    }
    return `HTTP ${res.status}`;
  }

  // HTML — never show markup
  if (text.trimStart().startsWith("<")) {
    return `HTTP ${res.status}`;
  }

  // Plain text — limit length, strip control chars
  const cleaned = text.replace(/[\x00-\x1f]/g, " ").replace(/\s+/g, " ").trim();
  if (cleaned.length === 0) return `HTTP ${res.status}`;
  return cleaned.length <= 200 ? cleaned : cleaned.slice(0, 200) + "…";
}
