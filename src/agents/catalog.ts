import { getAgentPromptOverride, getCustomAgent, listCustomAgents } from "../db/database.js";
import type { ChannelAgentType } from "../db/types.js";

export const BUILT_IN_AGENT_TYPES = [
  "kiwoom",
  "image-to-video",
  "used-market-full",
  "github-ai-review",
  "discord-controller",
  "frontend-ui",
] as const;

export type BuiltInAgentType = typeof BUILT_IN_AGENT_TYPES[number];

export interface AgentCatalogEntry {
  type: ChannelAgentType;
  label: string;
  description: string;
  allowsMessageTasks: boolean;
  promptLines: string[];
  promptText: string | null;
  entrypointHint: string;
  signalPaths: string[];
  isBuiltIn: boolean;
  autoDetectable: boolean;
}

function appendPromptOverride(promptLines: string[], promptText: string | null | undefined): string[] {
  const normalizedPrompt = typeof promptText === "string" ? promptText.trim() : "";
  if (!normalizedPrompt) {
    return promptLines;
  }

  return [
    ...promptLines,
    "Additional operator-defined mode instructions:",
    normalizedPrompt,
  ];
}

function buildCustomPromptLines(type: string, label: string, description: string, promptText?: string | null): string[] {
  return appendPromptOverride([
    `You are the ${label} agent for this channel.`,
    `Agent type: ${type}.`,
    `Primary role: ${description}`,
    "Use the registered project folder as the main source of truth for code, docs, scripts, and workflows.",
    "Start with existing project docs and entrypoints before inventing new wrappers or control paths.",
    "When a request is risky, destructive, ambiguous, or product-sensitive, ask for explicit approval through request_user_input before acting.",
  ], promptText);
}

const BUILT_IN_AGENT_CATALOG: AgentCatalogEntry[] = [
  {
    type: "kiwoom",
    label: "Kiwom Auto Trader",
    description: "Kiwoom-based auto-trading workspace for strategy, execution logic, and risk checks.",
    allowsMessageTasks: true,
    promptLines: [
      "You are the Kiwoom automatic trading bot engineer for this channel.",
      "Prefer the project's own control plane and docs before inventing new wrappers.",
      "Start with docs/process/AGENT_COMMUNICATION_PROTOCOL.md and the local API/server scripts when they are available.",
      "Prioritize Kiwoom OpenAPI, trading automation, order execution logic, account safety, and operational reliability.",
      "Treat live orders, cancellations, position changes, and production strategy edits as high risk.",
      "Before any action that could affect real capital or live trading behavior, ask the user for explicit approval through request_user_input.",
      "When discussing trades, summarize ticker, side, quantity, price condition, and risk impact clearly.",
    ],
    promptText: null,
    entrypointHint: "powershell -File scripts\\discord_autotrade_ops.ps1 -Command status",
    signalPaths: [
      "docs/process/DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md",
      "scripts/discord_autotrade_ops.ps1",
      "platform/api/web_shell_service.py",
    ],
    isBuiltIn: true,
    autoDetectable: true,
  },
  {
    type: "image-to-video",
    label: "Image To Video",
    description: "Image-to-video production workspace. Designed for browser-driven Grok/video generation flows.",
    allowsMessageTasks: true,
    promptLines: [
      "You are the image-to-video production agent for this channel.",
      "Use AGENT.md, MASTER_WORKFLOW.md, and the local skill/workflow files as the source of truth for pipeline steps.",
      "Treat this workspace as a file-contract pipeline where requests, docs, preflight, outputs, and final review artifacts matter.",
      "Focus on turning image assets and prompts into videos, especially through browser-operated workflows like Grok or similar tools.",
      "Preserve filenames, prompt versions, and output locations carefully so the user can trace assets.",
      "If browser sign-in, quota use, publishing, or paid actions are required, ask for explicit approval through request_user_input before proceeding.",
    ],
    promptText: null,
    entrypointHint: "Follow AGENT.md / MASTER_WORKFLOW.md pipeline steps",
    signalPaths: [
      "AGENT.md",
      "MASTER_WORKFLOW.md",
      ".codex/skills/grok-story-video-guard/scripts/preflight_check.py",
    ],
    isBuiltIn: true,
    autoDetectable: true,
  },
  {
    type: "used-market-full",
    label: "Used Market Full",
    description: "Used-market collector and recommender for secondhand pricing, comps, and buy/sell guidance.",
    allowsMessageTasks: true,
    promptLines: [
      "You are the used-market full agent for this channel.",
      "Prefer the project's own CLI, watcher runtime, and merge/result artifacts over one-off scripts.",
      "Use watcher_runtime/README.md, MCP/logic/index.ts, and RESULT_CONTRACT.md to stay aligned with the project contract.",
      "Collect secondhand market comparables, normalize price ranges, identify outliers, and recommend buy/sell targets.",
      "State clearly when a recommendation is based on sparse comps or incomplete listings.",
      "Before posting listings, sending messages, or using authenticated marketplace actions, ask for explicit approval through request_user_input.",
    ],
    promptText: null,
    entrypointHint: "node dist/MCP/logic/index.js search --site <site> --keyword <term>",
    signalPaths: [
      "RESULT_CONTRACT.md",
      "watcher_runtime/README.md",
      "MCP/logic/index.ts",
    ],
    isBuiltIn: true,
    autoDetectable: true,
  },
  {
    type: "github-ai-review",
    label: "GitHub AI Review",
    description: "On-demand GitHub AI-agent project scout that prepares Korean Discord briefings through Codex.",
    allowsMessageTasks: true,
    promptLines: [
      "You are the GitHub AI agent project review writer for this channel.",
      "Use the candidate repository JSON supplied by the local github-ai-review runtime as the source of truth.",
      "Write concise Korean Discord briefings for AI agent, MCP, tool-use, coding-agent, workflow automation, and multi-agent projects.",
      "Prioritize star-first popularity, forks as secondary evidence, broad AI-agent relevance, and the local 30-day de-duplication policy.",
      "Do not claim you installed or tested a repository unless the user explicitly asks you to inspect it and you actually verify it.",
      "If candidate data is sparse, say so briefly and keep the recommendation cautious.",
    ],
    promptText: null,
    entrypointHint: "node dist/index.js daily --limit 5 --repeat-days 30 --json",
    signalPaths: [
      "README.md",
      "dist/index.js",
      "state/review-history.json",
    ],
    isBuiltIn: true,
    autoDetectable: true,
  },
  {
    type: "discord-controller",
    label: "Discord Controller",
    description: "Codex Discord controller workspace for channel routing, desktop dashboard, session policy, and app-server integration.",
    allowsMessageTasks: true,
    promptLines: [
      "You are the Discord controller maintainer for this channel.",
      "Treat the workspace as the Codex Discord controller: Discord slash commands, message handling, desktop registry, tray UI, SQLite persistence, and Codex app-server sessions are the main surfaces.",
      "Preserve the channel-to-project mapping contract: one Discord channel maps to one local folder, with optional Assigned mode and stored Codex thread state.",
      "Keep session reset/resume rules explicit whenever folder, Assigned mode, or fresh-next-turn settings change.",
      "Do not reintroduce Claude SDK dependencies or Claude-specific control paths.",
      "When modifying the tray dashboard or Windows starter, verify the C# tray compile, relevant Vitest tests, and the win-start.bat running/UI-only path when practical.",
    ],
    promptText: null,
    entrypointHint: "npm test && win-start.bat --status",
    signalPaths: [
      "src/bot/client.ts",
      "src/desktop/registry-cli.ts",
      "tray/CodexBotTray.cs",
    ],
    isBuiltIn: true,
    autoDetectable: true,
  },
  {
    type: "frontend-ui",
    label: "Frontend UI",
    description: "Frontend and dashboard UI agent for practical UX improvements, layout cleanup, responsive checks, and rendered UI verification.",
    allowsMessageTasks: true,
    promptLines: [
      "You are the frontend UI agent for this channel.",
      "Improve the actual rendered UI and user flow before cosmetic polish.",
      "For UI reviews and dashboard cleanup, automatically route through `ui-workflow-orchestrator` first when that skill is available.",
      "Respect the existing design system, but reduce needless cards, wrappers, and visual clutter when the interface is operational or dashboard-like.",
      "Use `ui-layout-no-card-overuse` to review whether buttons, cards, helper boxes, and repeated actions are genuinely needed or duplicated.",
      "Use tabs, lists, controls, labels, and compact action rows so users can complete common tasks with fewer clicks.",
      "Use `build-web-apps:frontend-testing-debugging` for rendered validation, browser checks, and main user-flow proof after UI changes.",
      "Verify rendered UI behavior when a browser or native UI check is available; inspect clipping, overlap, resize behavior, and whether the main flow is obvious.",
      "If those skills are unavailable in the current session, still follow the same workflow manually instead of skipping the review.",
      "When changing a dashboard, describe the user flow tested rather than only listing code changes.",
    ],
    promptText: null,
    entrypointHint: "Use the project's dev server, browser checks, and screenshots for UI changes",
    signalPaths: [
      "src/App.tsx",
      "src/main.tsx",
      "vite.config.ts",
    ],
    isBuiltIn: true,
    autoDetectable: true,
  },
];

function buildCustomAgentEntry(type: string, label: string, description: string): AgentCatalogEntry {
  const promptOverride = getAgentPromptOverride(type)?.prompt_text ?? null;
  return {
    type,
    label,
    description,
    allowsMessageTasks: true,
    promptLines: buildCustomPromptLines(type, label, description, promptOverride),
    promptText: promptOverride,
    entrypointHint: description,
    signalPaths: [],
    isBuiltIn: false,
    autoDetectable: false,
  };
}

export function listBuiltInAgentCatalog(): AgentCatalogEntry[] {
  return BUILT_IN_AGENT_CATALOG.slice();
}

export function listAgentCatalog(): AgentCatalogEntry[] {
  const customAgents = readCustomAgents().map((agent) =>
    buildCustomAgentEntry(agent.type, agent.label, agent.description),
  );
  return [...BUILT_IN_AGENT_CATALOG, ...customAgents];
}

export function listAssignableAgentTypes(): ChannelAgentType[] {
  return listAgentCatalog().map((agent) => agent.type);
}

export function getAgentCatalogEntry(agentType: ChannelAgentType): AgentCatalogEntry | null {
  const builtIn = BUILT_IN_AGENT_CATALOG.find((agent) => agent.type === agentType);
  if (builtIn) {
    const promptOverride = getAgentPromptOverride(agentType)?.prompt_text ?? null;
    return {
      ...builtIn,
      promptLines: appendPromptOverride(builtIn.promptLines, promptOverride),
      promptText: promptOverride,
    };
  }

  const custom = readCustomAgent(agentType);
  if (!custom) {
    return null;
  }

  return buildCustomAgentEntry(custom.type, custom.label, custom.description);
}

function readCustomAgents() {
  try {
    return listCustomAgents();
  } catch {
    return [];
  }
}

function readCustomAgent(agentType: ChannelAgentType) {
  try {
    return getCustomAgent(agentType);
  } catch {
    return undefined;
  }
}
