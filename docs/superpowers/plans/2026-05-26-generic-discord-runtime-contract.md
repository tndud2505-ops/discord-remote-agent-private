# Generic Discord Runtime Contract Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a reusable filesystem-based Discord inbox/outbox contract that any registered project can adopt, then wire the controller to use it without hardcoded project-specific routing.

**Architecture:** Introduce a generic transport module that reads `.codex-discord/discord-transport.json`, writes inbound Discord messages into `inbox/pending`, drains `outbox/pending` back to Discord, and records question responses into the inbox. Update the message and interaction handlers to delegate through this common transport before any mode-specific legacy bridge.

**Tech Stack:** TypeScript, Node.js filesystem APIs, Discord.js, Vitest

---

### Task 1: Add the generic filesystem transport module

**Files:**
- Create: `src/project-contracts/discord-transport.ts`
- Test: `src/project-contracts/discord-transport.test.ts`

- [ ] **Step 1: Write the failing transport tests**

Already written in `src/project-contracts/discord-transport.test.ts` for:
- contract discovery
- inbox user-message enqueue
- outbox message delivery and sent archive
- outbox question response -> inbox answer file

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/project-contracts/discord-transport.test.ts`
Expected: FAIL because `src/project-contracts/discord-transport.ts` does not exist yet.

- [ ] **Step 3: Write minimal transport implementation**

Create a transport module that:
- resolves `.codex-discord/discord-transport.json`
- ensures inbox/outbox directories exist
- writes `user-message` and `question-response` JSON files into `inbox/pending`
- polls registered projects for `outbox/pending/*.json`
- sends `message` items to Discord
- sends `question` items as controller-built Discord prompts
- archives processed items into `outbox/sent`

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- src/project-contracts/discord-transport.test.ts`
Expected: PASS

### Task 2: Route Discord messages through the generic project contract

**Files:**
- Modify: `src/bot/handlers/message.ts`
- Modify: `src/bot/handlers/message.test.ts`

- [ ] **Step 1: Write the failing routing test**

Already written in `src/bot/handlers/message.test.ts` for:
- contract-enabled projects bypassing both `used-market-full` bridge and normal Codex session routing

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- src/bot/handlers/message.test.ts`
Expected: FAIL because the handler still calls the legacy `used-market-full` bridge first.

- [ ] **Step 3: Write minimal routing implementation**

Update the message handler so that:
- Codex pending custom input still resolves first
- generic transport pending custom input resolves second
- contract-enabled projects enqueue a `user-message` inbox item and return before legacy mode bridges or Codex sessions

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- src/bot/handlers/message.test.ts`
Expected: PASS

### Task 3: Wire generic question interactions and startup polling

**Files:**
- Modify: `src/bot/handlers/interaction.ts`
- Modify: `src/codex/output-formatter.ts`
- Modify: `src/bot/client.ts`

- [ ] **Step 1: Write the failing integration tests if behavior is uncovered**

Prefer extending transport tests instead of adding a large end-to-end suite unless a gap remains after module-level coverage.

- [ ] **Step 2: Implement the minimal interaction and poller wiring**

Add:
- a custom question prefix for runtime-contract prompts
- generic button/select handlers that write inbox answers
- startup `start(client)` call for the generic poller

- [ ] **Step 3: Run focused tests**

Run:
- `npm test -- src/project-contracts/discord-transport.test.ts`
- `npm test -- src/bot/handlers/message.test.ts`

Expected: PASS

### Task 4: Verify no regressions and document the new contract

**Files:**
- Modify: `src/agents/domain-guides.ts`
- Create: `docs/PROJECT_RUNTIME_DISCORD_CONTRACT.md`

- [ ] **Step 1: Add the contract documentation and project guidance**

Document:
- contract file location
- inbox/outbox folder layout
- `user-message`, `message`, `question`, and `question-response` payload shapes
- optional sync command behavior

- [ ] **Step 2: Run repo verification**

Run:
- `npm test`
- `npm run build`

Expected: all tests pass and build succeeds
