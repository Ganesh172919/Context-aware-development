# Context-Aware Development

The kind of development which is required for the future with AI agents.

## Overview

This repository is dedicated to researching and implementing context-aware
development practices for AI agents. It explores how agents can maintain
continuity, understand past decisions, and align their actions with long-term
goals.

## Core Research

The primary research content is located in the `agent-cognition-research/` folder.
This serves as agent cognition infrastructure, not just documentation.

### Key Components

| Folder | Purpose |
| --- | --- |
| `agent-cognition-research/core-concepts/` | Foundational definitions: context, goals, and their interaction |
| `agent-cognition-research/protocols/` | Operational procedures for agent behavior |
| `agent-cognition-research/registries/` | Living documents tracking system state |
| `agent-cognition-research/research/` | Academic frameworks and experimental approaches |
| `agent-cognition-research/templates/` | Reusable structures for recording decisions, components, and constraints |
| `agent-cognition-research/prompts/` | Prompt styles for context capture and retrieval |
| `Context/` | Live memory store for project-specific context units |

### Core Problem Addressed

Agents forget why things exist, what they already built, and what success actually means.

This research addresses this by enabling agents to:
- Maintain continuity across iterations
- Understand past decisions and tradeoffs
- Align actions with long-term goals
- Avoid redundant rebuilding or regressions
- Improve systems incrementally rather than reactively

### Key Concepts

- Context: Compressed, high-signal memory that allows agents to reason correctly
- Goals: Control signals for agent behavior, not static objectives
- Invariants: Conditions that must always remain true
- Iterative memory: Mechanisms for preserving intent across development cycles

## Getting Started

For agents:
1. Load relevant context from `agent-cognition-research/core-concepts/`
2. Identify active goals from `agent-cognition-research/registries/`
3. Check invariants and constraints before acting
4. Load and update project-specific context in `Context/`
5. Update context only when intent changes

For researchers:
1. Review `agent-cognition-research/research/research_agenda.md`
2. Explore the experimental frameworks
3. Contribute to open research questions

## Final Principle

Agents should never rebuild understanding. They should only refine it.

This repository exists so agents can:
- Think less (compressed knowledge reduces computation)
- Recall faster (structured memory enables rapid retrieval)
- Act more accurately (context-aware decisions reduce errors)
- Build systems that compound (progress accumulates, never resets)
