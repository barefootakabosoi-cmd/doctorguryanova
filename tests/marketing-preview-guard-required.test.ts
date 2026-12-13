import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const marketingDir = path.resolve(__dirname, "../src/app/api/marketing");

/** Recursively find all route.ts files under a directory */
function findRouteFiles(dir: string): string[] {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...findRouteFiles(fullPath));
    } else if (entry.name === "route.ts") {
      files.push(fullPath);
    }
  }
  return files.sort();
}

const routeFiles = findRouteFiles(marketingDir);

describe("marketing preview guard required", () => {
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = { ...originalEnv, VERCEL_ENV: "preview" };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  // ── Structural inventory ──────────────────────────────────────────
  it("every marketing route.ts has previewGuard() as the first operation in each exported method", () => {
    expect(routeFiles.length).toBeGreaterThanOrEqual(13);

    for (const filePath of routeFiles) {
      const content = fs.readFileSync(filePath, "utf-8");
      const rel = path.relative(marketingDir, filePath);

      // Find all exported async HTTP-method functions
      const exportRe = /export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\s*\(/g;
      let match: RegExpExecArray | null;

      while ((match = exportRe.exec(content)) !== null) {
        const method = match[1];
        const afterExport = content.slice(match.index);

        // Split into lines and skip the export line itself
        const lines = afterExport.split("\n");
        let guardLine = -1;
        let firstRealOp = -1;

        for (let i = 1; i < lines.length; i++) {
          const trimmed = lines[i].trim();
          if (trimmed.includes("previewGuard()")) {
            guardLine = i;
            break;
          }
          if (
            trimmed &&
            !trimmed.startsWith("//") &&
            !trimmed.startsWith("/*") &&
            !trimmed.startsWith("*") &&
            !trimmed.startsWith("}") &&
            !trimmed.startsWith("{") &&
            !trimmed.startsWith("import")
          ) {
            firstRealOp = i;
            break;
          }
        }

        expect(
          guardLine,
          `${rel}: ${method}() must call previewGuard() as the very first operation (guard before any other logic)`
        ).toBeGreaterThanOrEqual(0);

        if (firstRealOp > 0) {
          expect(
            guardLine,
            `${rel}: ${method}() must call previewGuard() before any other operation (guard at line ${guardLine}, first real op at line ${firstRealOp})`
          ).toBeLessThan(firstRealOp);
        }
      }
    }
  });

  // ── Future-proofing: no new route file can be added without guard ─
  it("new marketing route.ts files must include previewGuard in every exported method", () => {
    for (const filePath of routeFiles) {
      const content = fs.readFileSync(filePath, "utf-8");
      const exportRe = /export\s+async\s+function\s+(GET|POST|PUT|PATCH|DELETE|OPTIONS|HEAD)\s*\(/g;
      const methods: string[] = [];
      let m: RegExpExecArray | null;
      while ((m = exportRe.exec(content)) !== null) {
        methods.push(m[1]);
      }

      // Every exported method must reference previewGuard
      const guardCount = (content.match(/previewGuard/g) || []).length;
      expect(
        guardCount,
        `${path.relative(marketingDir, filePath)}: expected at least ${methods.length} previewGuard reference(s) for ${methods.join(", ")}, found ${guardCount}`
      ).toBeGreaterThanOrEqual(methods.length);
    }
  });

  // ── Behavioral: each handler returns 503 in preview ───────────────
  it("all marketing routes return 503 in preview deployment", async () => {
    for (const filePath of routeFiles) {
      const rel = path.relative(marketingDir, filePath);
      const mod = await import(filePath);

      const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "HEAD"].filter(
        (m) => typeof (mod as Record<string, unknown>)[m] === "function"
      );

      for (const method of methods) {
        const handler = (mod as Record<string, Function>)[method] as (
          req: NextRequest
        ) => Promise<Response>;

        const request = new NextRequest(
          `https://preview.example.com/api/marketing/test`,
          { method, headers: { "content-type": "application/json" } }
        );

        const response = await handler(request);
        expect(
          response.status,
          `${rel}: ${method}() should return 503 in preview`
        ).toBe(503);

        const text = await response.text();
        expect(text).toContain("Preview deployment");
      }
    }
  });
});
