import { describe, expect, it } from "vitest";
import { isAgentTaskTransitionAllowed, isSourceVerificationSuccessful, MAX_AGENT_TASK_ATTEMPTS } from "./types";

describe("AI agent task lifecycle", () => {
  it("allows only the declared forward transitions", () => {
    expect(isAgentTaskTransitionAllowed("proposed", "awaiting_approval")).toBe(true);
    expect(isAgentTaskTransitionAllowed("proposed", "running")).toBe(true);
    expect(isAgentTaskTransitionAllowed("awaiting_approval", "approved")).toBe(true);
    expect(isAgentTaskTransitionAllowed("approved", "running")).toBe(true);
    expect(isAgentTaskTransitionAllowed("failed", "running")).toBe(true);
    expect(isAgentTaskTransitionAllowed("running", "completed")).toBe(true);
    expect(isAgentTaskTransitionAllowed("running", "failed")).toBe(true);
    expect(isAgentTaskTransitionAllowed("failed", "running")).toBe(true);
  });

  it("does not allow skipping approval or restarting terminal tasks", () => {
    expect(isAgentTaskTransitionAllowed("proposed", "approved")).toBe(false);
    expect(isAgentTaskTransitionAllowed("awaiting_approval", "running")).toBe(false);
    expect(isAgentTaskTransitionAllowed("completed", "running")).toBe(false);
    expect(isAgentTaskTransitionAllowed("failed", "approved")).toBe(false);
    expect(isAgentTaskTransitionAllowed("cancelled", "proposed")).toBe(false);
  });
});

describe("read-only source verification", () => {
  it("accepts only explicit healthy or valid-empty source states", () => {
    expect(isSourceVerificationSuccessful("ok")).toBe(true);
    expect(isSourceVerificationSuccessful("empty")).toBe(true);
    expect(isSourceVerificationSuccessful("partial")).toBe(false);
    expect(isSourceVerificationSuccessful("error")).toBe(false);
    expect(isSourceVerificationSuccessful("not-configured")).toBe(false);
    expect(isSourceVerificationSuccessful(undefined)).toBe(false);
  });

  it("uses a bounded retry count", () => {
    expect(MAX_AGENT_TASK_ATTEMPTS).toBe(3);
  });
});
