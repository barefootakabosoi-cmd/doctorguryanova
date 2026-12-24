# Multi-step Workflow Planner

## Purpose
The Workflow Planner validates and orders multi-step business plans before execution. It supports dependencies, required capabilities, owner approval gates, estimates, budget ceilings, success criteria, stop conditions, and irreversible-action warnings.

## Safety model
- Every workflow and task is tenant-bound.
- Dependency references must exist; cycles and duplicate IDs are rejected.
- Downstream tasks remain blocked until prerequisites are ready.
- Missing capabilities block a task.
- Owner approval is represented as an explicit task gate.
- Irreversible tasks require owner approval and a documented statement about compensation or non-compensability.
- Estimates use integer minor currency units and one workflow currency.
- Budget insufficiency blocks the plan.
- The planner returns a plan only; it never invokes adapters, reserves funds, grants permissions, or schedules work.

## Execution boundary
A host may persist a validated plan as a proposal. Each mutating task must be converted into an immutable BusinessAction and sent through the central Permission Engine and Action Dispatcher, which re-check tenant, integration status, current permissions, approval fingerprint, budget, kill switch, idempotency and verification. Planner approval is not execution authorization.
