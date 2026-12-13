import { describe, it, expect } from "vitest";
import { extractApiError } from "../src/components/marketing/api-error";

function mockResponse(body: string, status: number, contentType: string): Response {
  return new Response(body, {
    status,
    headers: { "content-type": contentType },
  });
}

describe("extractApiError", () => {
  describe("JSON responses", () => {
    it("returns error field from JSON", async () => {
      const res = mockResponse('{"error":"Invalid period"}', 400, "application/json");
      await expect(extractApiError(res)).resolves.toBe("Invalid period");
    });

    it("falls back to HTTP status when JSON has no error field", async () => {
      const res = mockResponse('{"ok":false}', 400, "application/json");
      await expect(extractApiError(res)).resolves.toBe("HTTP 400");
    });

    it("falls back to HTTP status on malformed JSON", async () => {
      const res = mockResponse('{"broken":', 500, "application/json");
      await expect(extractApiError(res)).resolves.toBe("HTTP 500");
    });

    it("handles JSON array response", async () => {
      const res = mockResponse('["error"]', 500, "application/json");
      await expect(extractApiError(res)).resolves.toBe("HTTP 500");
    });
  });

  describe("HTML responses (Preview Guard 503, proxy errors)", () => {
    it("does not expose raw HTML — returns HTTP status", async () => {
      const html = "<html><body>Service Unavailable</body></html>";
      const res = mockResponse(html, 503, "text/html");
      const msg = await extractApiError(res);
      expect(msg).toBe("HTTP 503");
      expect(msg).not.toContain("<html>");
      expect(msg).not.toContain("Service Unavailable");
    });

    it("handles HTML with leading whitespace", async () => {
      const html = "  <!DOCTYPE html><title>Down</title>";
      const res = mockResponse(html, 503, "text/html; charset=utf-8");
      await expect(extractApiError(res)).resolves.toBe("HTTP 503");
    });

    it("handles short HTML snippet", async () => {
      const res = mockResponse("<h1>Error</h1>", 502, "text/html");
      await expect(extractApiError(res)).resolves.toBe("HTTP 502");
    });
  });

  describe("Plain text responses", () => {
    it("returns plain text message", async () => {
      const res = mockResponse("Service Unavailable", 503, "text/plain");
      await expect(extractApiError(res)).resolves.toBe("Service Unavailable");
    });

    it("returns HTTP status for empty body", async () => {
      const res = mockResponse("", 403, "text/plain");
      await expect(extractApiError(res)).resolves.toBe("HTTP 403");
    });

    it("truncates long text beyond 200 chars", async () => {
      const long = "x".repeat(300);
      const res = mockResponse(long, 500, "text/plain");
      const msg = await extractApiError(res);
      expect(msg).toHaveLength(201); // 200 chars + "…"
      expect(msg).toMatch(/…$/);
    });

    it("truncates exactly at 200 chars", async () => {
      const text = "a".repeat(200);
      const res = mockResponse(text, 400, "text/plain");
      const msg = await extractApiError(res);
      expect(msg).toBe(text);
    });

    it("cleans control characters from text", async () => {
      const res = mockResponse("Error\x00\x01\x02occurred", 500, "text/plain");
      await expect(extractApiError(res)).resolves.toBe("Error occurred");
    });

    it("normalises whitespace", async () => {
      const res = mockResponse("error    details", 400, "text/plain");
      await expect(extractApiError(res)).resolves.toBe("error details");
    });
  });

  describe("No content-type header", () => {
    it("treats body starting with { as JSON", async () => {
      const res = new Response('{"error":"bad request"}', { status: 400 });
      await expect(extractApiError(res)).resolves.toBe("bad request");
    });

    it("treats body starting with < as HTML", async () => {
      const res = new Response("<html>gone</html>", { status: 410 });
      await expect(extractApiError(res)).resolves.toBe("HTTP 410");
    });
  });
});
