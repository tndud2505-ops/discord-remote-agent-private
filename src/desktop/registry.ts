import fs from "node:fs";
import path from "node:path";
import type { ChannelAgentType, SessionStatus } from "../db/types.js";
import { listAgentCatalog, listBuiltInAgentCatalog } from "../agents/catalog.js";

export interface DesktopRegistryRow {
  channel_id: string;
  guild_id: string;
  project_path: string;
  auto_approve: number;
  created_at: string;
  agent_type: ChannelAgentType | null;
  channel_override_agent_type: ChannelAgentType | null;
  workspace_default_agent_type: ChannelAgentType | null;
  workspace_allowed_agent_types: ChannelAgentType[];
  effective_agent_type: ChannelAgentType | null;
  session_id: string | null;
  status: SessionStatus | null;
  last_activity: string | null;
}

export interface SupportedAgentSpec {
  type: ChannelAgentType;
  label: string;
  description: string;
  promptText: string | null;
  entrypointHint: string;
  signalPaths: string[];
  isBuiltIn: boolean;
  autoDetectable: boolean;
  visibleInPicker: boolean;
}

export interface AgentSignalAssessment {
  type: ChannelAgentType;
  label: string;
  entrypointHint: string;
  runtimeRoot: string | null;
  matchedSignals: string[];
  missingSignals: string[];
  signalScore: number;
}

export interface RegistrationAssessment {
  channelId: string;
  guildId: string;
  projectPath: string;
  workspaceDefaultAgentType: ChannelAgentType | null;
  channelOverrideAgentType: ChannelAgentType | null;
  effectiveAgentType: ChannelAgentType | null;
  availableAgentTypes: ChannelAgentType[];
  selectedAgentType: ChannelAgentType | null;
  assignedMode: RegistrationDisplaySummary;
  selectedAgent: AgentSignalAssessment;
  bestMatch: AgentSignalAssessment | null;
  bestFit: RegistrationDisplaySummary;
  modeAlignment: RegistrationDisplaySummary & {
    state: "aligned" | "optional-upgrade" | "mismatch";
  };
  readiness: ProjectReadiness;
  health: "ok" | "warning";
  warnings: string[];
  recommendedAction: RegistrationRecommendedAction | null;
  nextAction: string;
  runtimeContractSummary: string;
  discordTargetSummary: string;
  starterPrompt?: string | null;
  starterPromptReason?: string | null;
  autoApprove: boolean;
  sessionId: string | null;
  status: SessionStatus | null;
  lastActivity: string | null;
}

export interface ProjectReadiness {
  level: "generic" | "guided" | "native-control-plane";
  title: string;
  summary: string;
  signalsSummary: string;
  nextSteps: string[];
}

export interface RegistrationDisplaySummary {
  title: string;
  summary: string;
}

export interface RegistrationRecommendedAction {
  type: "set-agent" | "clear-agent";
  title: string;
  summary: string;
  agentType: ChannelAgentType | null;
  discordCommand: string | null;
}

export interface DesktopRegistrySnapshot {
  supportedAgents: SupportedAgentSpec[];
  registrations: RegistrationAssessment[];
  summary: {
    totalRegistrations: number;
    warningCount: number;
    supportedAgentCount: number;
    genericCount: number;
    guidedCount: number;
    nativeControlPlaneCount: number;
  };
}

function getSupportedAgentSpecs(): SupportedAgentSpec[] {
  return listAgentCatalog().map((agent) => ({
    type: agent.type,
    label: agent.label,
    description: agent.description,
    promptText: agent.promptText,
    entrypointHint: agent.entrypointHint,
    signalPaths: agent.signalPaths,
    isBuiltIn: agent.isBuiltIn,
    autoDetectable: agent.autoDetectable,
    visibleInPicker: agent.visibleInPicker,
  }));
}

export const SUPPORTED_AGENT_SPECS: SupportedAgentSpec[] = listBuiltInAgentCatalog().map((agent) => ({
  type: agent.type,
  label: agent.label,
  description: agent.description,
  promptText: agent.promptText,
  entrypointHint: agent.entrypointHint,
  signalPaths: agent.signalPaths,
  isBuiltIn: agent.isBuiltIn,
  autoDetectable: agent.autoDetectable,
  visibleInPicker: agent.visibleInPicker,
}));

function pathExists(filePath: string): boolean {
  try {
    fs.accessSync(filePath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function readJsonFile(filePath: string): unknown | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function readPackageScripts(projectPath: string): Record<string, string> | null {
  const payload = readJsonFile(path.join(projectPath, "package.json"));
  if (!payload || typeof payload !== "object" || !("scripts" in payload)) {
    return null;
  }

  const scripts = (payload as { scripts?: unknown }).scripts;
  if (!scripts || typeof scripts !== "object") {
    return null;
  }

  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(scripts)) {
    if (typeof value === "string") {
      normalized[key] = value;
    }
  }

  return Object.keys(normalized).length > 0 ? normalized : null;
}

function listVisibleProjectEntries(projectPath: string): string[] {
  try {
    return fs
      .readdirSync(projectPath, { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith("."))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
}

function isBootstrapWorkspace(projectPath: string): boolean {
  const visibleEntries = listVisibleProjectEntries(projectPath);
  if (visibleEntries.length === 0) {
    return true;
  }

  if (visibleEntries.length === 1 && visibleEntries[0] === "package.json") {
    const payload = readJsonFile(path.join(projectPath, "package.json"));
    if (!payload || typeof payload !== "object") {
      return false;
    }

    const scripts = (payload as { scripts?: unknown }).scripts;
    const hasScripts = Boolean(scripts && typeof scripts === "object" && Object.keys(scripts as object).length > 0);
    return !hasScripts;
  }

  return false;
}

function detectGenericGuidance(projectPath: string): {
  hasReadme: boolean;
  stableScripts: string[];
} {
  const scripts = readPackageScripts(projectPath) ?? {};
  const stableScripts = ["dev", "start", "test", "build"].filter((scriptName) =>
    typeof scripts[scriptName] === "string" && scripts[scriptName]!.trim().length > 0,
  );

  return {
    hasReadme: pathExists(path.join(projectPath, "README.md")),
    stableScripts,
  };
}

function listCandidateRoots(projectPath: string): string[] {
  const roots = [projectPath];
  try {
    for (const entry of fs.readdirSync(projectPath, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        roots.push(path.join(projectPath, entry.name));
      }
    }
  } catch {
    return roots;
  }
  return roots;
}

function assessAgentAtPath(projectPath: string, spec: SupportedAgentSpec): AgentSignalAssessment {
  if (!spec.autoDetectable || spec.signalPaths.length === 0) {
    return {
      type: spec.type,
      label: spec.label,
      entrypointHint: spec.entrypointHint,
      runtimeRoot: null,
      matchedSignals: [],
      missingSignals: [],
      signalScore: 0,
    };
  }

  let bestRoot: string | null = null;
  let bestMatchedSignals: string[] = [];

  for (const candidateRoot of listCandidateRoots(projectPath)) {
    const matchedSignals = spec.signalPaths.filter((signalPath) =>
      pathExists(path.join(candidateRoot, signalPath)),
    );
    if (matchedSignals.length > bestMatchedSignals.length) {
      bestMatchedSignals = matchedSignals;
      bestRoot = candidateRoot;
    }
  }

  return {
    type: spec.type,
    label: spec.label,
    entrypointHint: spec.entrypointHint,
    runtimeRoot: bestMatchedSignals.length > 0 ? bestRoot : null,
    matchedSignals: bestMatchedSignals,
    missingSignals: spec.signalPaths.filter((signalPath) => !bestMatchedSignals.includes(signalPath)),
    signalScore: bestMatchedSignals.length,
  };
}

function findSpec(agentType: ChannelAgentType | null): SupportedAgentSpec | null {
  if (!agentType) return null;
  return getSupportedAgentSpecs().find((spec) => spec.type === agentType) ?? null;
}

function isUserFacingSpec(spec: SupportedAgentSpec | null): boolean {
  return Boolean(spec?.visibleInPicker && !spec?.isBuiltIn);
}

function uniqueAgentTypes(values: Array<ChannelAgentType | null | undefined>): ChannelAgentType[] {
  const seen = new Set<string>();
  const result: ChannelAgentType[] = [];
  for (const value of values) {
    if (!value || value === "generic" || seen.has(value)) {
      continue;
    }
    seen.add(value);
    result.push(value);
  }
  return result;
}

function hasStrongRuntimeSignals(assessment: AgentSignalAssessment | null): boolean {
  return (assessment?.signalScore ?? 0) >= 3;
}

function buildReadinessSignalsSummary(
  projectPath: string,
  strongestSignalScore: number,
  bestMatch: AgentSignalAssessment | null,
  genericGuidance: { hasReadme: boolean; stableScripts: string[] },
): string {
  const signalParts: string[] = [];

  if (strongestSignalScore >= 1 && bestMatch) {
    const matchedSignals = bestMatch.matchedSignals.length > 0
      ? bestMatch.matchedSignals.join(", ")
      : "no matched runtime files";
    signalParts.push(`${bestMatch.label} hints: ${matchedSignals}`);
  } else {
    signalParts.push("no specialized runtime files detected");
  }

  signalParts.push(genericGuidance.hasReadme ? "README.md detected" : "no README.md detected");
  signalParts.push(
    genericGuidance.stableScripts.length > 0
      ? `stable package scripts: ${genericGuidance.stableScripts.join(", ")}`
      : "no stable package scripts detected",
  );

  if (isBootstrapWorkspace(projectPath)) {
    signalParts.unshift("workspace is brand-new or nearly empty");
  }

  return `Signals detected: ${signalParts.join("; ")}.`;
}

function buildReadiness(
  projectPath: string,
  selectedAgent: AgentSignalAssessment,
  bestMatch: AgentSignalAssessment | null,
): ProjectReadiness {
  const strongest = bestMatch?.signalScore ?? 0;
  const runtimeRoot = bestMatch?.runtimeRoot ?? selectedAgent.runtimeRoot ?? projectPath;
  const genericGuidance = detectGenericGuidance(projectPath);
  const signalsSummary = buildReadinessSignalsSummary(projectPath, strongest, bestMatch, genericGuidance);

  if (strongest === 0 && isBootstrapWorkspace(projectPath)) {
    return {
      level: "generic",
      title: "Generic empty workspace: ready to bootstrap",
      summary:
        "This folder is brand-new or nearly empty, so Discord can help bootstrap the first files, scripts, and README without any project-side integration.",
      signalsSummary,
      nextSteps: [
        "Send a normal Discord message to bootstrap the project, create files, or ask Codex to scaffold the first commands.",
        "Once the first files exist, keep using Generic mode unless the workspace later grows a real project-specific runtime.",
        "Add a README with the intended run/test/build commands when the project shape becomes clearer.",
      ],
    };
  }

  if (strongest >= 3) {
    return {
      level: "native-control-plane",
      title: "Project-native control plane detected",
      summary:
        "This workspace already exposes a dedicated runtime contract. The Discord controller should prefer the project's own scripts, CLI entrypoints, logs, and result directories instead of ad-hoc shell commands.",
      signalsSummary,
      nextSteps: [
        `Use the detected runtime root first: ${runtimeRoot}`,
        "Keep the selected agent aligned with the workspace signals or switch to the suggested best-match agent.",
        "Document any high-risk commands or result folders so Discord turns stay on the safe path.",
      ],
    };
  }

  if (strongest >= 1 || genericGuidance.hasReadme || genericGuidance.stableScripts.length > 0) {
    const guidanceSummaryParts: string[] = [];
    if (genericGuidance.hasReadme) {
      guidanceSummaryParts.push("a README");
    }
    if (genericGuidance.stableScripts.length > 0) {
      guidanceSummaryParts.push(`stable package scripts (${genericGuidance.stableScripts.join(", ")})`);
    }

    const guidanceSummary = guidanceSummaryParts.length > 0
      ? ` Signals detected: ${guidanceSummaryParts.join(" and ")}.`
      : "";

    return {
      level: "guided",
      title: "Light project guidance detected",
      summary:
        "This workspace can already work through Codex, but it benefits from a small amount of local guidance such as a README, a known run command, or a clear results folder." +
        guidanceSummary,
      signalsSummary,
      nextSteps: [
        "Keep Generic mode and start using the project now; the existing README, scripts, or output folders already give Codex enough guidance to begin safely.",
        "Optionally tighten the README with the preferred run/test/build/status commands if operators need less guesswork.",
        "Keep one obvious entrypoint or script name for recurring tasks so the controller does not have to guess later.",
        "If the project produces outputs, name a stable results or logs location that Codex can inspect quickly.",
      ],
    };
  }

  return {
    level: "generic",
    title: "Generic project: usable with zero custom integration",
    summary:
      "This project can still be used from Discord without any project-side Discord integration. Codex can open the folder, read files, run ordinary commands, answer questions, and make code changes even when no custom runbook exists yet.",
    signalsSummary,
    nextSteps: [
      "Use /register for the folder, then send normal messages right away for analysis, edits, and ordinary commands.",
      "If the project grows, add a README with the main run/test/build commands to reduce guesswork.",
      "Only add a specialized agent or project-native runbook when the workspace actually needs one.",
    ],
  };
}

function buildAssignedModeSummary(
  agentType: ChannelAgentType | null,
  channelOverrideAgentType: ChannelAgentType | null,
  workspaceDefaultAgentType: ChannelAgentType | null,
  selectedAgent: AgentSignalAssessment,
): RegistrationDisplaySummary {
  if (!agentType) {
    return {
      title: "Generic mode",
      summary:
        "Discord will use the normal Codex workspace flow here. This is the safest default for ordinary repos that mainly need code reading, edits, and standard commands.",
    };
  }

  if (channelOverrideAgentType === "generic") {
    return {
      title: "Generic override selected",
      summary:
        "This channel explicitly overrides the workspace default and stays in generic Codex project mode.",
    };
  }

  if (channelOverrideAgentType) {
    return {
      title: `${selectedAgent.label} override selected`,
      summary:
        "Discord will use a channel-specific override here instead of inheriting the workspace default mode.",
    };
  }

  if (workspaceDefaultAgentType) {
    return {
      title: `${selectedAgent.label} workspace default`,
      summary:
        "This channel inherits the workspace default mode, so Discord will follow that shared runtime unless the channel is overridden.",
    };
  }

  return {
    title: `${selectedAgent.label} selected`,
    summary:
      "Discord will target this workspace through the selected specialized runtime whenever the project needs its own runbook, wrapper scripts, or control-plane conventions.",
  };
}

function buildAvailableAgentTypes(
  row: DesktopRegistryRow,
  bestMatch: AgentSignalAssessment | null,
): ChannelAgentType[] {
  const explicit = Array.isArray(row.workspace_allowed_agent_types) ? row.workspace_allowed_agent_types : [];
  const filteredExplicit = explicit.filter((value) => isUserFacingSpec(findSpec(value)));
  if (explicit.length > 0) {
    return uniqueAgentTypes([
      ...filteredExplicit,
      isUserFacingSpec(findSpec(row.workspace_default_agent_type)) ? row.workspace_default_agent_type : null,
      isUserFacingSpec(findSpec(row.channel_override_agent_type)) ? row.channel_override_agent_type : null,
      hasStrongRuntimeSignals(bestMatch) && isUserFacingSpec(findSpec(bestMatch?.type ?? null)) ? bestMatch?.type ?? null : null,
    ]);
  }

  return uniqueAgentTypes([
    isUserFacingSpec(findSpec(row.workspace_default_agent_type)) ? row.workspace_default_agent_type : null,
    isUserFacingSpec(findSpec(row.channel_override_agent_type)) ? row.channel_override_agent_type : null,
    hasStrongRuntimeSignals(bestMatch) && isUserFacingSpec(findSpec(bestMatch?.type ?? null)) ? bestMatch?.type ?? null : null,
  ]);
}

function buildBestFitSummary(
  bestMatch: AgentSignalAssessment | null,
  readiness: ProjectReadiness,
): RegistrationDisplaySummary {
  if (!bestMatch || bestMatch.signalScore === 0) {
    return {
      title: "Generic workspace fit",
      summary:
        readiness.level === "guided"
          ? "No full specialized runtime was detected. Keep generic mode unless this project later grows a clearer native control plane."
          : "No specialized runtime signals were detected. Generic mode is the right default for this workspace today.",
    };
  }

  if (!hasStrongRuntimeSignals(bestMatch)) {
    return {
      title: `${bestMatch.label} hints detected`,
      summary:
        "Some files resemble a specialized workflow, but there is not enough evidence yet to treat this workspace as a project-native control plane. Keep Generic mode unless the project exposes a clearer runtime contract.",
    };
  }

  const rootHint = bestMatch.runtimeRoot ? ` under ${bestMatch.runtimeRoot}` : "";
  return {
    title: `${bestMatch.label} signals detected`,
    summary: `The strongest workspace signals point to \`${bestMatch.type}\`${rootHint}. Align the assigned mode with that runtime when the channel should follow its project-native workflow.`,
  };
}

function buildNextAction(
  agentType: ChannelAgentType | null,
  readiness: ProjectReadiness,
  recommendedAction: RegistrationRecommendedAction | null,
): string {
  if (recommendedAction?.type === "set-agent" && recommendedAction.agentType) {
    return agentType
      ? `Switch this channel to \`${recommendedAction.agentType}\` mode so Discord follows the workspace's detected runtime.`
      : `Switch this channel to \`${recommendedAction.agentType}\` mode if Discord should follow the detected project-native runtime.`;
  }

  if (recommendedAction?.type === "clear-agent") {
    return "Return this channel to Generic mode unless this workspace still needs a specialized runtime contract.";
  }

  if (readiness.level === "generic") {
    if (readiness.title === "Generic empty workspace: ready to bootstrap") {
      return "Keep Generic mode and use Discord to bootstrap the project from this empty workspace.";
    }
    return "Keep Generic mode and start using the project immediately from Discord.";
  }

  if (readiness.level === "guided") {
    return "Keep Generic mode and start using the project now; tighten the README or stable commands later only if operators need less guesswork.";
  }

  return readiness.nextSteps[0] ?? "Review the detected workspace guidance before changing modes.";
}

function buildRuntimeContractSummary(
  projectPath: string,
  readiness: ProjectReadiness,
  selectedAgent: AgentSignalAssessment,
  bestMatch: AgentSignalAssessment | null,
): string {
  const runtimeRoot = bestMatch?.runtimeRoot ?? selectedAgent.runtimeRoot ?? projectPath;

  if (readiness.level === "native-control-plane") {
    return `Best for right now: runtime status checks, safe wrapper commands, logs, and result folders through the project-native workflow. The repo-side structure exposes a runtime contract. Runtime contract root: ${runtimeRoot}.`;
  }

  if (readiness.level === "guided") {
    return "Best for right now: read the README, run stable scripts, inspect logs/results, and make normal code changes without changing the channel mode.";
  }

  if (readiness.title === "Generic empty workspace: ready to bootstrap") {
    return "Best for right now: first-file bootstrap work, repo setup, and early command scaffolding. No repo-side runtime contract is required yet.";
  }

  return "Best for right now: repo tours, code edits, tests/builds, and ordinary commands. No repo-side runtime contract is required.";
}

function buildDiscordTargetSummary(
  agentType: ChannelAgentType | null,
  readiness: ProjectReadiness,
  selectedAgent: AgentSignalAssessment,
  recommendedAction: RegistrationRecommendedAction | null,
): string {
  if (agentType) {
    if (selectedAgent.entrypointHint) {
      return `Discord will target the selected \`${agentType}\` runtime. Primary entrypoint hint: ${selectedAgent.entrypointHint}`;
    }
    return "Discord will target the selected specialized runtime for this channel.";
  }

  if (recommendedAction?.type === "set-agent" && recommendedAction.agentType) {
    return `Discord will stay on the standard Codex workspace flow today. If this channel should follow the repo's native runtime instead, switch to \`${recommendedAction.agentType}\`.`;
  }

  if (readiness.level === "guided") {
    return "Discord will use the standard Codex workspace flow, leaning on the repo's README or obvious scripts only as lightweight guidance.";
  }

  if (readiness.title === "Generic empty workspace: ready to bootstrap") {
    return "Discord will use the standard Codex workspace flow so operators can bootstrap files, scripts, and a README directly from this channel.";
  }

  return "Discord will use the standard Codex workspace flow for reading files, editing code, and running ordinary commands.";
}

function buildStarterPrompt(
  projectPath: string,
  readiness: ProjectReadiness,
  bestMatch: AgentSignalAssessment | null,
): { prompt: string; reason: string } {
  const scripts = readPackageScripts(projectPath);

  if (readiness.level === "native-control-plane" && hasStrongRuntimeSignals(bestMatch)) {
    return {
      prompt: "check the runtime status and summarize what this workspace controls",
      reason:
        "This workspace already looks like a project-native runtime, so a status-oriented first prompt is safer than improvising commands.",
    };
  }

  if (scripts?.test) {
    return {
      prompt: "run the tests and summarize any failures",
      reason:
        "A package.json test script was detected, so starting with test status gives the operator a concrete baseline immediately.",
    };
  }

  if (scripts?.build) {
    return {
      prompt: "run the build and summarize any errors",
      reason:
        "A package.json build script was detected, so build health is a concrete first check for this workspace.",
    };
  }

  if (pathExists(path.join(projectPath, "README.md"))) {
    return {
      prompt: "read the README and summarize the safest way to work in this repo",
      reason:
        "A README is present, so the quickest low-confusion first step is to have Codex summarize the local workflow before deeper work.",
    };
  }

  if (isBootstrapWorkspace(projectPath)) {
    return {
      prompt: "inspect this folder and suggest the first setup steps",
      reason:
        "This folder looks brand-new or nearly empty, so a bootstrap-style first prompt is clearer than asking Codex for entrypoints that may not exist yet.",
    };
  }

  return {
    prompt: "analyze this project and tell me the main entrypoints",
    reason:
      "This is a safe first message for a normal repo with no custom runtime because it helps the operator understand structure before making changes.",
  };
}

function buildModeAlignmentSummary(
  agentType: ChannelAgentType | null,
  bestMatch: AgentSignalAssessment | null,
  bestFit: RegistrationDisplaySummary,
  recommendedAction: RegistrationRecommendedAction | null,
): RegistrationAssessment["modeAlignment"] {
  if (recommendedAction?.type === "clear-agent") {
    return {
      state: "mismatch",
      title: "Mismatch: selected runtime has no supporting workspace signals",
      summary:
        "Discord is pointed at a specialized runtime, but this project path does not currently show matching runtime signals. Clear the specialized mode unless the runtime contract lives somewhere else.",
    };
  }

  if (recommendedAction?.type === "set-agent" && !agentType && recommendedAction.agentType) {
    return {
      state: "optional-upgrade",
      title: `Optional upgrade: ${recommendedAction.agentType} signals detected`,
      summary:
        "Generic mode is still safe, but this workspace already looks opinionated enough that switching modes may make Discord follow the project-native workflow more consistently.",
    };
  }

  if (recommendedAction?.type === "set-agent" && recommendedAction.agentType) {
    return {
      state: "mismatch",
      title: `Mismatch: stronger ${recommendedAction.agentType} workspace fit detected`,
      summary:
        "The channel mode and the strongest workspace signals disagree. Switch modes if this channel should follow the project's own runtime contract instead of the current specialized selection.",
    };
  }

  if (!agentType) {
    return {
      state: "aligned",
      title: "Aligned: generic mode fits this workspace",
      summary: bestFit.summary,
    };
  }

  const label = bestMatch?.label ?? "selected runtime";
  return {
    state: "aligned",
    title: `Aligned: ${label} matches the workspace`,
    summary:
      "The selected specialized runtime lines up with the strongest workspace signals, so operators can keep using this channel mode as-is.",
  };
}

function buildRecommendedDiscordCommand(
  actionType: RegistrationRecommendedAction["type"],
  agentType: ChannelAgentType | null,
): string | null {
  if (actionType === "clear-agent") {
    return "/agent clear";
  }

  if (actionType === "set-agent" && agentType) {
    return `/agent set type:${agentType}`;
  }

  return null;
}

export function assessProjectRegistration(row: DesktopRegistryRow): RegistrationAssessment {
  const supportedAgents = getSupportedAgentSpecs();
  const assessments = supportedAgents.map((spec) => assessAgentAtPath(row.project_path, spec));
  const legacyDirectSelection = row.agent_type && row.channel_override_agent_type === undefined && row.workspace_default_agent_type === undefined;
  const channelOverrideAgentType = row.channel_override_agent_type ?? (legacyDirectSelection ? row.agent_type : null);
  const workspaceDefaultAgentType = row.workspace_default_agent_type ?? null;
  const effectiveAgentType = row.effective_agent_type ?? channelOverrideAgentType ?? workspaceDefaultAgentType ?? row.agent_type;
  const selectedSpec = findSpec(effectiveAgentType);
  const selectedAgent = selectedSpec
    ? assessments.find((assessment) => assessment.type === selectedSpec.type)!
    : {
        type: "github-ai-review" as ChannelAgentType,
        label: "Unassigned",
        entrypointHint: "",
        runtimeRoot: null,
        matchedSignals: [],
        missingSignals: [],
        signalScore: 0,
      };
  const bestMatch = [...assessments].sort((left, right) => right.signalScore - left.signalScore)[0] ?? null;
  const warnings: string[] = [];
  const readiness = buildReadiness(row.project_path, selectedAgent, bestMatch?.signalScore ? bestMatch : null);
  const bestFit = buildBestFitSummary(bestMatch?.signalScore ? bestMatch : null, readiness);
  const starterPrompt = buildStarterPrompt(row.project_path, readiness, bestMatch?.signalScore ? bestMatch : null);
  const availableAgentTypes = buildAvailableAgentTypes(
    {
      ...row,
      channel_override_agent_type: channelOverrideAgentType,
      workspace_default_agent_type: workspaceDefaultAgentType,
      effective_agent_type: effectiveAgentType,
    },
    bestMatch?.signalScore ? bestMatch : null,
  );
  let recommendedAction: RegistrationRecommendedAction | null = null;

  if (!effectiveAgentType) {
    if (hasStrongRuntimeSignals(bestMatch) && isUserFacingSpec(findSpec(bestMatch?.type ?? null))) {
      warnings.push(
        `This project is still in generic mode, but workspace signals suggest the specialized agent \`${bestMatch.type}\`.`,
      );
      recommendedAction = {
        type: "set-agent",
        title: `Use ${bestMatch.type}`,
        summary: `Switch this channel from generic mode to \`${bestMatch.type}\`.`,
        agentType: bestMatch.type,
        discordCommand: buildRecommendedDiscordCommand("set-agent", bestMatch.type),
      };
    }
  } else if (
    selectedSpec?.autoDetectable !== false &&
    hasStrongRuntimeSignals(bestMatch) &&
    isUserFacingSpec(findSpec(bestMatch?.type ?? null)) &&
    bestMatch &&
    bestMatch.signalScore > selectedAgent.signalScore &&
    bestMatch.type !== effectiveAgentType
  ) {
    warnings.push(
      `Selected agent \`${effectiveAgentType}\` does not match the strongest workspace signals. Suggested agent: \`${bestMatch.type}\`.`,
    );
    recommendedAction = {
      type: "set-agent",
      title: `Switch to ${bestMatch.type}`,
      summary: `Replace \`${effectiveAgentType}\` with \`${bestMatch.type}\` for this channel.`,
      agentType: bestMatch.type,
      discordCommand: buildRecommendedDiscordCommand("set-agent", bestMatch.type),
    };
  } else if (selectedSpec?.autoDetectable !== false && selectedAgent.signalScore === 0) {
    warnings.push(`Selected agent \`${effectiveAgentType}\` has no matching runtime signals in this project path.`);
    if (channelOverrideAgentType) {
      recommendedAction = {
        type: "clear-agent",
        title: "Use generic mode",
        summary: `Clear \`${effectiveAgentType}\` and let this channel fall back to the workspace default or generic mode.`,
        agentType: null,
        discordCommand: buildRecommendedDiscordCommand("clear-agent", null),
      };
    }
  }

  return {
    channelId: row.channel_id,
    guildId: row.guild_id,
    projectPath: row.project_path,
    workspaceDefaultAgentType,
    channelOverrideAgentType,
    effectiveAgentType,
    availableAgentTypes,
    selectedAgentType: effectiveAgentType,
    assignedMode: buildAssignedModeSummary(
      effectiveAgentType,
      channelOverrideAgentType,
      workspaceDefaultAgentType,
      selectedAgent,
    ),
    selectedAgent,
    bestMatch: bestMatch?.signalScore ? bestMatch : null,
    bestFit,
    modeAlignment: buildModeAlignmentSummary(
      effectiveAgentType,
      bestMatch?.signalScore ? bestMatch : null,
      bestFit,
      recommendedAction,
    ),
    readiness,
    health: warnings.length > 0 ? "warning" : "ok",
    warnings,
    recommendedAction,
    nextAction: buildNextAction(effectiveAgentType, readiness, recommendedAction),
    runtimeContractSummary: buildRuntimeContractSummary(
      row.project_path,
      readiness,
      selectedAgent,
      bestMatch?.signalScore ? bestMatch : null,
    ),
    discordTargetSummary: buildDiscordTargetSummary(effectiveAgentType, readiness, selectedAgent, recommendedAction),
    starterPrompt: starterPrompt.prompt,
    starterPromptReason: starterPrompt.reason,
    autoApprove: row.auto_approve === 1,
    sessionId: row.session_id,
    status: row.status,
    lastActivity: row.last_activity,
  };
}

export function buildDesktopRegistrySnapshot(rows: DesktopRegistryRow[]): DesktopRegistrySnapshot {
  const registrations = rows.map(assessProjectRegistration);
  const supportedAgents = getSupportedAgentSpecs();
  return {
    supportedAgents,
    registrations,
    summary: {
      totalRegistrations: registrations.length,
      warningCount: registrations.filter((registration) => registration.health === "warning").length,
      supportedAgentCount: supportedAgents.length,
      genericCount: registrations.filter((registration) => registration.readiness.level === "generic").length,
      guidedCount: registrations.filter((registration) => registration.readiness.level === "guided").length,
      nativeControlPlaneCount: registrations.filter((registration) => registration.readiness.level === "native-control-plane").length,
    },
  };
}
