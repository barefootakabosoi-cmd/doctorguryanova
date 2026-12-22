/**
 * AI Marketing Director task lifecycle.
 * Read-only analytics may run automatically. Technical proposals require
 * explicit admin approval and can create draft PRs only; production changes,
 * external actions, financial actions and medical-content tasks remain disabled.
 */

export const MAX_AGENT_TASK_ATTEMPTS = 3;

export type AgentTaskStatus =
  | "proposed"
  | "awaiting_approval"
  | "approved"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type AgentTaskRisk = "read_only" | "internal" | "external" | "financial" | "medical_content";

export type AgentToolName =
  | "get_marketing_overview"
  | "run_seo_audit"
  | "get_conversion_summary";

export interface AgentTaskToolCall {
  name: AgentToolName;
  input: { period: "7d" | "30d" | "90d" };
}

export interface AgentTaskProposal {
  category: "technical_seo" | "performance" | "accessibility" | "analytics";
  targetPath: string;
  changeSummary: string;
  expectedImpact: string;
  evidence: string[];
}

export interface AgentTask {
  id: string;
  title: string;
  description: string;
  rationale: string;
  risk: AgentTaskRisk;
  status: AgentTaskStatus;
  createdAt: string;
  updatedAt: string;
  createdBy: "ai" | "admin" | "system";
  tool?: AgentTaskToolCall;
  proposal?: AgentTaskProposal;
  verificationSourceId?: string;
  attempts?: number;
  approval?: {
    requestedAt: string;
    approvedAt?: string;
    approvedBy?: string;
    note?: string;
  };
  resultSummary?: string;
  errorCode?: string;
}

export interface AgentTaskAuditEntry {
  id: string;
  taskId: string;
  event: "created" | "approval_requested" | "approved" | "started" | "completed" | "failed" | "cancelled";
  actor: "ai" | "admin" | "system";
  timestamp: string;
  summary: string;
}

export const AGENT_TASK_TRANSITIONS: Record<AgentTaskStatus, AgentTaskStatus[]> = {
  proposed: ["awaiting_approval", "running", "cancelled"],
  awaiting_approval: ["approved", "cancelled"],
  approved: ["running", "cancelled"],
  running: ["completed", "failed"],
  completed: [],
  failed: ["running"],
  cancelled: [],
};

export function isAgentTaskTransitionAllowed(from: AgentTaskStatus, to: AgentTaskStatus): boolean {
  return AGENT_TASK_TRANSITIONS[from].includes(to);
}

export function isSourceVerificationSuccessful(status: unknown): boolean {
  return status === "ok" || status === "empty";
}
