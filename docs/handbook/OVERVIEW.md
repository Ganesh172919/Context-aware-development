---
doc_id: DOC-HANDBOOK-OVERVIEW
owner: ContextOS Maintainers
audience:
  - engineer
  - contributor
  - stakeholder
status: active
last_verified: 2026-03-22
review_cycle_days: 30
source_of_truth: narrative
depends_on:
  - docs/handbook/README.md
  - README.md
  - docs/ARCHITECTURE.md
---

# Project Overview

## What ContextOS Is

ContextOS is a local-first system for context-aware software development with AI agents.
Its stable product spine is a CLI called `cad` plus a TypeScript SDK published as `context-aware-development`.

The project treats developer context as a managed asset instead of a one-off prompt.
That means context is stored, validated, retrieved, reused, traced, and optimized with explicit rules rather than hidden inside chat history.

## The Problem It Solves

Most agent-assisted coding workflows fail for predictable reasons:

- Too much irrelevant repository content is sent to the model.
- The important project knowledge is scattered across docs, memory, code, and developer habits.
- Agent runs are hard to review after the fact.
- Cost and token waste are discovered too late.
- Secondary surfaces such as IDE plugins or hosted dashboards drift away from the actual product logic.

ContextOS addresses those issues by combining structured project memory, deterministic retrieval, review-first execution, and run observability.

## Core Product Idea

The system is built around three connected ideas:

1. Store project knowledge in durable, reviewable local files.
2. Retrieve only the subset of context required for the current task.
3. Persist enough artifacts from each run to make the next run cheaper, safer, and easier to debug.

That shows up in three product pillars:

- `Retrieve`: select relevant context under explicit budget constraints.
- `Run`: execute local-agent workflows with staging, evidence, validation, and artifacts.
- `Optimize`: expose waste drivers, cache reuse, and follow-up recommendations.

## Target Audience

### Primary audience

- Individual developers using AI coding agents inside local repositories.
- Contributors extending ContextOS itself.
- Engineering teams experimenting with reproducible local-plus-cloud agent workflows.

### Secondary audience

- Tool builders integrating the SDK or CLI into other applications.
- Platform engineers creating thin wrappers around stable ContextOS contracts.
- Researchers studying context selection, traceability, memory, and reproducibility.

## Key Features

- Deterministic context packaging with token and character budgets.
- File-backed context, goals, decisions, invariants, components, and iteration history.
- CLI-first workflows that work without any hosted service.
- TypeScript SDK for in-process integration.
- Review-first local-agent runs with persisted run artifacts under `.cad/runs/`.
- Retrieval diagnostics, evaluation suites, tuning workflows, and feedback loops.
- Runtime caches for retrieval corpus, context index, and semsearch data.
- Optional local cloud stack, hosted dashboard, worker, and runner support.
- Documentation and docs verification treated as product-quality requirements.

## Real-World Use Cases

### Large-repository task scoping

A developer working in a broad monorepo needs only the architecture, invariants, and components relevant to one feature.
ContextOS can package that subset, preserve the selection rationale, and keep the prompt budget bounded.

### Review-first AI implementation

A developer wants an agent to attempt a change without silently mutating the working tree.
ContextOS can run the task in a staged workspace, write a patch and evidence, and require an explicit apply step.

### Retrieval quality work

A contributor wants to improve recall for a certain task family, such as debugging or release work.
ContextOS provides tuning profiles, evaluation suites, retrieval diagnostics, and feedback capture.

### Tool integration without contract drift

A VS Code extension or automation service wants to expose project features without reimplementing retrieval, validation, or run semantics.
ContextOS keeps the CLI and shared modules as the source of truth.

### Local-first plus optional cloud coordination

A team wants the core workflow to remain usable offline and locally, but also wants a dashboard, project sync, or runner coordination.
ContextOS keeps those capabilities in optional secondary lanes instead of making them prerequisites.

## Repository Lanes And Support Levels

### Stable and primary

- Root CLI in `src/cli.ts`
- TypeScript SDK in `src/cad-sdk/`
- Retrieval, runtime, stores, and local-agent execution in `src/`
- Internal TypeScript workspaces in `packages/`

### Active but secondary

- Cloud control plane in `cloud/apps/web/` and `cloud/apps/worker/`
- VS Code extension in `context-ide/vscode/`
- Docs website in `website/`

### Experimental or research-oriented

- Python labs runtime in `platform/`
- Advanced agent/kernel paths under `src/agent/kernel/`
- Research corpus in `agent-cognition-research/` and generated artifacts in `research/`

## Why The Design Is Local-First

The local-first design is not a convenience feature. It is a control feature.
It keeps the core workflows auditable and portable:

- the source of truth is the repository plus `.cad/` runtime artifacts
- retrieval can run without a hosted service
- run artifacts can be reviewed locally
- failures can be debugged from files rather than opaque remote state

Cloud services extend the product; they do not define the core behavior.

## What Good Looks Like

ContextOS is working as intended when:

- `cad` commands are deterministic and usable from a plain local shell
- retrieval chooses focused context instead of broad, generic context
- local-agent runs write evidence, trace, and diff artifacts that can be inspected later
- optimization reports identify concrete savings opportunities
- integrations stay thin and aligned with the CLI or shared modules
- contributors can extend the system without having to reverse-engineer hidden state
