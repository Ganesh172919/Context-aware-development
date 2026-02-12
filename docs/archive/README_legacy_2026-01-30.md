# Legacy Root README (Archived)

This file preserves the repository’s original root `README.md` content from git commit `5d2fdbe` (timestamp `2026-01-30`).

It is intentionally kept verbatim below for historical context.

---

# Context-Aware Development

The kind of development which is required for the future with AI agents.

## Overview

This repository is dedicated to researching and implementing **context-aware development practices** for AI agents. It explores how agents can maintain continuity, understand past decisions, and align their actions with long-term goals.

## Core Research

The primary research content is located in the [`agent-cognition-research/`](./agent-cognition-research/) folder, which serves as **agent cognition infrastructure**—not just documentation, but a persistent cognitive scaffold for AI agents.

### Key Components

| Folder                                                        | Purpose                                                                  |
| ------------------------------------------------------------- | ------------------------------------------------------------------------ |
| [`core-concepts/`](./agent-cognition-research/core-concepts/) | Foundational definitions: context, goals, and their interaction          |
| [`protocols/`](./agent-cognition-research/protocols/)         | Operational procedures for agent behavior                                |
| [`registries/`](./agent-cognition-research/registries/)       | Living documents tracking system state                                   |
| [`research/`](./agent-cognition-research/research/)           | Academic frameworks and experimental approaches                          |
| [`templates/`](./agent-cognition-research/templates/)         | Reusable structures for recording decisions, components, and constraints |

### Core Problem Addressed

> **Agents forget why things exist, what they already built, and what success actually means.**

This research addresses this by enabling agents to:

- Maintain continuity across iterations
- Understand past decisions and tradeoffs
- Align actions with long-term goals
- Avoid redundant rebuilding or regressions
- Improve systems incrementally rather than reactively

### Key Concepts

- **Context**: Compressed, high-signal memory that allows agents to reason correctly without re-deriving systems from scratch
- **Goals**: Control signals for agent behavior, not static objectives
- **Invariants**: Conditions that must always remain true
- **Iterative Memory**: Mechanisms for preserving intent across development cycles

## Getting Started

For agents:

1. Load relevant context from `core-concepts/`
2. Identify active goals from `registries/`
3. Check invariants and constraints before acting
4. Update context only when intent changes

For researchers:

1. Review the [`research_agenda.md`](./agent-cognition-research/research/research_agenda.md)
2. Explore the experimental frameworks
3. Consider contributing to open research questions

## Final Principle

---

## Learning Notes (Added)

### Why this file is archived

This document is preserved as a historical snapshot of the project’s early framing.
For current onboarding and “what is true today”, prefer:

- root `README.md` (product surface + quickstart),
- `docs/README.md` (documentation index),
- `docs/ARCHITECTURE.md` / `docs/CLI_REFERENCE.md` / `docs/SCHEMA_REFERENCE.md` (implementation truth).

### What evolved since 2026-01-30 (high level)

The repo now includes:

- a working `cad` CLI + `cad-sdk` implementation with deterministic validation/retrieval/search,
- mechanical governance gates (`cad check`, docs drift checks, retrieval regression checks),
- and committed iteration/adoption evidence workflows.

> **Agents should never rebuild understanding. They should only refine it.**

This repository exists so agents can:

- **Think less** — Compressed knowledge reduces computation
- **Recall faster** — Structured memory enables rapid retrieval
- **Act more accurately** — Context-aware decisions reduce errors
- **Build systems that compound** — Progress accumulates, never resets
