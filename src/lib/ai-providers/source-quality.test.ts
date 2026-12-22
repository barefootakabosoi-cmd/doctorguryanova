import { describe, expect, it } from "vitest";
import { getSourceQuality } from "./source-quality";
import type { SourceState } from "../marketing/types";

const source = (status: SourceState["status"]): SourceState => ({
  id: "test-source",
  label: "Test source",
  status,
});

describe("source quality semantics", () => {
  it("does not equate a successful request with fresh or complete data", () => {
    const quality = getSourceQuality(source("ok"), true);
    expect(quality.configured).toBe(true);
    expect(quality.requestSucceeded).toBe(true);
    expect(quality.dataReceived).toBe(true);
    expect(quality.fresh).toBeNull();
    expect(quality.complete).toBeNull();
  });

  it("keeps an empty response distinct from a failed request", () => {
    const quality = getSourceQuality(source("empty"), false);
    expect(quality.requestSucceeded).toBe(true);
    expect(quality.dataReceived).toBe(false);
    expect(quality.complete).toBeNull();
  });

  it("marks partial data as incomplete without claiming it is fresh", () => {
    const quality = getSourceQuality(source("partial"), true);
    expect(quality.requestSucceeded).toBe(true);
    expect(quality.complete).toBe(false);
    expect(quality.fresh).toBeNull();
  });

  it("does not infer configuration from a generic request error", () => {
    const quality = getSourceQuality(source("error"));
    expect(quality.configured).toBeNull();
    expect(quality.requestSucceeded).toBe(false);
  });

  it("marks unconfigured sources as not configured and not complete", () => {
    const quality = getSourceQuality(source("not-configured"));
    expect(quality.configured).toBe(false);
    expect(quality.requestSucceeded).toBe(false);
    expect(quality.complete).toBe(false);
  });

  it("does not invent whether data was received when coverage is unknown", () => {
    const quality = getSourceQuality(source("ok"));
    expect(quality.dataReceived).toBeNull();
  });
});
