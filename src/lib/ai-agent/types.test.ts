import { describe, expect, it } from "vitest";
import { isAgentTaskTransitionAllowed } from "./types";

describe("AI agent task lifecycle", () => {
  it("allows only the declared forward transitions", () => {
    expect(isAgentTaskTransitionAllowed("proposed", "awaiting_approval")).toBe(true);
    expect(isAgentTaskTransitionAllowed("proposed", "running")).toBe(true);
    expect(isAgentTaskTransitionAllowed("awaiting_approval", "approved")).toBe(true);
    expect(isAgentTaskTransitionAllowed("approved", "running")).toBe(true);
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
