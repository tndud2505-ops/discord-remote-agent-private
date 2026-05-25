# Custom Agent Catalog Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let operators create custom agents from the desktop UI with name, description, and type, then have `/agent set`, `/agent list`, and tray mode pickers reflect those agents automatically.

**Architecture:** Replace the current hardcoded agent-role list with a shared catalog layer that merges built-in agents with custom agents stored in SQLite. Route the Discord command layer, session prompt/profile layer, registry snapshot/CLI, and tray UI through that shared catalog so one data source controls all visible agent options.

**Tech Stack:** TypeScript, Vitest, better-sqlite3, discord.js, Windows Forms tray app, SQLite

---

### Task 1: Shared Agent Catalog Boundary

**Files:**
- Create: `src/agents/catalog.ts`
- Modify: `src/db/types.ts`
- Modify: `src/db/database.ts`
- Test: `src/agents/profiles.test.ts`
- Test: `src/db/database.test.ts`

- [ ] Add failing tests for custom-agent persistence and lookup behavior.
- [ ] Add a persistent `custom_agents` table plus CRUD helpers.
- [ ] Split built-in agent identifiers from generic `ChannelAgentType = string`.
- [ ] Add a shared catalog helper that returns built-in + custom agents with stable metadata.

### Task 2: Discord Agent Command Integration

**Files:**
- Modify: `src/bot/commands/agent.ts`
- Modify: `src/bot/commands/help.ts`
- Modify: `src/bot/client.ts`
- Modify: `src/codex/session-manager.ts`
- Modify: `src/bot/handlers/message.ts`
- Test: `src/bot/commands/agent.test.ts`
- Test: `src/agents/profiles.test.ts`

- [ ] Write failing tests showing `/agent set` and `/agent list` include custom agents.
- [ ] Replace static slash choices with autocomplete backed by the shared catalog.
- [ ] Make agent status/list/help text render custom-agent names and descriptions.
- [ ] Generate default prompt/profile behavior for custom agents so saved channels can actually route turns through Codex.

### Task 3: Registry and Snapshot Integration

**Files:**
- Modify: `src/desktop/registry.ts`
- Modify: `src/desktop/registry-cli.ts`
- Test: `src/desktop/registry.test.ts`
- Test: `src/desktop/registry-cli.test.ts`

- [ ] Write failing tests for snapshot output and CLI commands around custom-agent catalog changes.
- [ ] Include custom agents in `supportedAgents`, mode validation, and connect/set operations.
- [ ] Add CLI commands to create/update/delete custom agents for the tray app.

### Task 4: Tray UI Agent Management

**Files:**
- Modify: `tray/CodexBotTray.cs`
- Test: `src/desktop/tray-startup.test.ts`

- [ ] Add a tray control-panel section for creating/updating custom agents with Korean-friendly labels.
- [ ] Make connect-mode dropdowns and agent catalog panels read the snapshot dynamically.
- [ ] Keep built-in agents visible but protect them from destructive edits.

### Task 5: Verification and Polish

**Files:**
- Modify: `README.md` if behavior changes need operator guidance
- Modify: `SETUP.md` if tray workflow changes need setup guidance

- [ ] Run focused Vitest suites while implementing each task.
- [ ] Run the full `npm test` suite.
- [ ] Run `npm run build`.
- [ ] Update operator-facing docs only where the new custom-agent workflow would otherwise be unclear.
