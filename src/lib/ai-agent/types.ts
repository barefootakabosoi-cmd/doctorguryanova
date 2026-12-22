/**
 * AI Marketing Director task lifecycle.
 *
 * This module deliberately models planning and approvals only. It does not
 * grant tasks the ability to execute external or production-changing actions.
 */

export type AgentTaskStatus =
  | "proposed"
  | "awaiting_approval"
  | "approved"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type AgentTaskRisk = "read_only" | "internal" | "external" | "financial" | "medical_content";

export interface AgentTask {
  id: string;
  title: string;
  description: string;
  rationale: string;
  risk: AgentTaskRisk;
  status: AgentTaskStatus;
  createdAt: string;
  updatedAt: string;
  createdBy: "ai" | "admin";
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
  proposed: ["awaiting_approval", "cancelled"],
  awaiting_approval: ["approved", "cancelled"],
  approved: ["running", "cancelled"],
  running: ["completed", "failed"],
  completed: [],
  failed: [],
  cancelled: [],
};

export function isAgentTaskTransitionAllowed(from: AgentTaskStatus, to: AgentTaskStatus): boolean {
  return AGENT_TASK_TRANSITIONS[from].includes(to);
}
