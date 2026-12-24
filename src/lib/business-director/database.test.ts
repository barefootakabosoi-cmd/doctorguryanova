import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("Business Director database credential isolation", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv("DATABASE_URL", "postgres://legacy-site-role:secret@db.example/site");
    vi.stubEnv("POSTGRES_PRISMA_URL", "postgres://legacy-site-role:secret@db.example/site");
    vi.stubEnv("POSTGRES_URL", "postgres://legacy-site-role:secret@db.example/site");
    vi.stubEnv("AI_BD_RUNTIME_DATABASE_URL", "");
    vi.stubEnv("AI_BD_BOOTSTRAP_DATABASE_URL", "");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("never falls back to the site's generic database credentials for runtime", async () => {
    const { getBusinessDirectorRuntimePool } = await import("./database");
    expect(() => getBusinessDirectorRuntimePool()).toThrow(
      "BUSINESS_DIRECTOR_RUNTIME_DATABASE_URL_NOT_CONFIGURED",
    );
  });

  it("never falls back to the site's generic database credentials for bootstrap", async () => {
    const { getBusinessDirectorBootstrapPool } = await import("./database");
    expect(() => getBusinessDirectorBootstrapPool()).toThrow(
      "BUSINESS_DIRECTOR_BOOTSTRAP_DATABASE_URL_NOT_CONFIGURED",
    );
  });
});
