import "dotenv/config";
import {
  clearChannelAgent,
  clearSession,
  clearAgentPromptOverride,
  deleteCustomAgent,
  getAgentPromptOverride,
  getAllProjects,
  getChannelAgent,
  getChannelAgentOverrideType,
  getEffectiveChannelAgentType,
  getCustomAgent,
  getProject,
  getSession,
  getWorkspaceProfile,
  getWorkspaceProfileForChannel,
  initDatabase,
  removeAgentTypeFromWorkspaceProfiles,
  registerProject,
  setAutoApprove,
  unregisterProject,
  upsertAgentPromptOverride,
  upsertChannelAgent,
  upsertCustomAgent,
  upsertWorkspaceProfile,
} from "../db/database.js";
import type { ChannelAgentType } from "../db/types.js";
import { listAssignableAgentTypes } from "../agents/catalog.js";
import { buildDesktopRegistrySnapshot, type DesktopRegistryRow } from "./registry.js";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  deleteProjectCommand,
  loadProjectCommandsManifest,
  resolveProjectCommand,
  upsertProjectCommand,
  validateProjectCommandArgs,
} from "../project-contracts/commands-manifest.js";
import { enqueueDiscordCommand } from "../project-contracts/discord-transport.js";

function parseArgs(argv: string[]): Map<string, string> {
  const parsed = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const value = argv[index + 1] && !argv[index + 1]!.startsWith("--")
      ? argv[++index]!
      : "true";
    parsed.set(key, value);
  }
  return parsed;
}

function emit(payload: unknown): void {
  process.stdout.write(`${JSON.stringify(payload)}\n`);
}

type RegistryCliPayload =
  | {
      ok: true;
      snapshot?: ReturnType<typeof buildDesktopRegistrySnapshot>;
      projectChanged?: boolean;
      agentChanged?: boolean;
      sessionReset?: boolean;
      clearedChannels?: number;
      manifest?: unknown;
      projectPath?: string;
    }
  | { ok: false; error: string; code?: string; detail?: string; suggestion?: string };

function failure(
  message: string,
  options?: { code?: string; detail?: string; suggestion?: string },
): RegistryCliPayload {
  return {
    ok: false,
    error: message,
    code: options?.code,
    detail: options?.detail,
    suggestion: options?.suggestion,
  };
}

function fail(message: string): never {
  emit(failure(message));
  process.exit(1);
}

function handleInitDatabaseError(error: unknown, command: string): RegistryCliPayload {
  const detail = error instanceof Error ? error.message : String(error);
  const code =
    typeof error === "object" && error && "code" in error && typeof error.code === "string"
      ? error.code
      : undefined;

  if (code === "SQLITE_READONLY") {
    return failure(
      "Workspace registry is unavailable because the controller database is read-only.",
      {
        code,
        detail,
        suggestion:
          "Check that this workspace has write access to data.db, then rerun the desktop panel or registry command outside any read-only sandbox.",
      },
    );
  }

  if (command === "snapshot" && code === "SQLITE_CANTOPEN") {
    return failure("Workspace registry is unavailable because the controller database has not been created yet.", {
      code,
      detail,
      suggestion:
        "Start the Discord controller once so it can create data.db, then reopen the desktop registry view.",
    });
  }

  return failure("Workspace registry is unavailable because the controller database could not be opened.", {
    code,
    detail,
    suggestion:
      "Start the bot once to initialize the controller database, then retry the desktop registry view.",
  });
}

function getDesktopRegistryRows(): DesktopRegistryRow[] {
  const projects = getAllProjects("");
  return projects.map((project) => {
    const agent = getChannelAgent(project.channel_id);
    const session = getSession(project.channel_id);
    return {
      channel_id: project.channel_id,
      guild_id: project.guild_id,
      project_path: project.project_path,
      auto_approve: project.auto_approve,
      created_at: project.created_at,
      agent_type: getEffectiveChannelAgentType(project.channel_id),
      channel_override_agent_type: agent?.agent_type ?? null,
      workspace_default_agent_type: getWorkspaceProfileForChannel(project.channel_id)?.default_agent_type ?? null,
      workspace_allowed_agent_types: getWorkspaceProfileForChannel(project.channel_id)?.allowed_agent_types ?? [],
      effective_agent_type: getEffectiveChannelAgentType(project.channel_id),
      session_id: session?.session_id ?? null,
      status: session?.status ?? null,
      last_activity: session?.last_activity ?? null,
    };
  });
}

function snapshot(): RegistryCliPayload {
  return { ok: true, snapshot: buildDesktopRegistrySnapshot(getDesktopRegistryRows()) };
}

function normalizeProjectPathForComparison(projectPath: string): string {
  return path
    .normalize(projectPath.trim())
    .replace(/[\\/]+$/, "")
    .toLowerCase();
}

function parseBooleanFlag(value: string | undefined): boolean {
  if (!value) return false;
  return value === "1" || value.toLowerCase() === "true" || value.toLowerCase() === "yes";
}

function parseAgentSelection(value: string | undefined): ChannelAgentType | null | undefined {
  if (value === undefined) return undefined;

  const normalized = value.trim().toLowerCase();
  if (normalized === "" || normalized === "generic" || normalized === "none" || normalized === "null") {
    return null;
  }

  if (!listAssignableAgentTypes().includes(normalized as ChannelAgentType)) {
    fail(`Unsupported agent type: ${value}`);
  }

  return normalized as ChannelAgentType;
}

function parseAllowedAgents(value: string | undefined): ChannelAgentType[] | undefined {
  if (value === undefined) return undefined;

  return value
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0 && part !== "generic") as ChannelAgentType[];
}

function parseJsonObjectArg(value: string | undefined, name: string): Record<string, unknown> {
  if (!value) {
    return {};
  }

  try {
    const payload = JSON.parse(value);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      fail(`${name} must be a JSON object.`);
    }
    return payload as Record<string, unknown>;
  } catch (error) {
    fail(`${name} could not be parsed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function parseJsonArrayArg(value: string | undefined, name: string): unknown[] {
  if (!value) {
    return [];
  }

  try {
    const payload = JSON.parse(value);
    if (!Array.isArray(payload)) {
      fail(`${name} must be a JSON array.`);
    }
    return payload;
  } catch (error) {
    fail(`${name} could not be parsed: ${error instanceof Error ? error.message : String(error)}`);
  }
}

function getRegisteredProjectOrFailure(channelId: string): { ok: true; projectPath: string } | RegistryCliPayload {
  const project = getProject(channelId);
  if (!project) {
    return failure(`No registered project was found for channel ${channelId}.`, {
      code: "PROJECT_NOT_FOUND",
      suggestion: "Connect the channel to a workspace first, then retry this command.",
    });
  }

  return {
    ok: true,
    projectPath: project.project_path,
  };
}

function connectWorkspace(args: Map<string, string>): RegistryCliPayload {
  const channelId = args.get("channel-id") ?? fail("Missing --channel-id");
  const guildId = args.get("guild-id") ?? fail("Missing --guild-id");
  const projectPath = args.get("project-path") ?? fail("Missing --project-path");
  const requestedAgentType = parseAgentSelection(args.get("agent-type"));
  const allowedAgents = parseAllowedAgents(args.get("allowed-agents"));
  const freshSession = parseBooleanFlag(args.get("fresh-session"));

  const existingProject = getProject(channelId);
  const existingAgentOverride = getChannelAgentOverrideType(channelId);
  const existingWorkspaceProfile = existingProject ? getWorkspaceProfile(existingProject.project_path) : undefined;
  const projectChanged =
    !existingProject ||
    normalizeProjectPathForComparison(existingProject.project_path) !== normalizeProjectPathForComparison(projectPath);

  const previousEffectiveAgentType = existingAgentOverride === "generic"
    ? null
    : existingAgentOverride ?? existingWorkspaceProfile?.default_agent_type ?? null;
  registerProject(channelId, projectPath, guildId);
  upsertWorkspaceProfile(projectPath, {
    defaultAgentType: requestedAgentType ?? null,
    allowedAgentTypes: allowedAgents,
  });
  clearChannelAgent(channelId);

  const nextEffectiveAgentType = requestedAgentType ?? null;
  const agentChanged = previousEffectiveAgentType !== nextEffectiveAgentType;

  const sessionReset = projectChanged || agentChanged || freshSession;
  if (sessionReset) {
    clearSession(channelId);
  }

  return { ok: true, projectChanged, agentChanged, sessionReset };
}

function setAgent(channelId: string, agentType: string): RegistryCliPayload {
  if (!listAssignableAgentTypes().includes(agentType as ChannelAgentType)) {
    fail(`Unsupported agent type: ${agentType}`);
  }

  const project = getProject(channelId);
  const existingAgent = getChannelAgent(channelId);
  const guildId = project?.guild_id ?? existingAgent?.guild_id;
  if (!guildId) fail(`Cannot resolve guild for channel ${channelId}`);

  upsertChannelAgent(channelId, guildId, agentType as ChannelAgentType);
  clearSession(channelId);
  return { ok: true };
}

function upsertCustomAgentDefinition(args: Map<string, string>): RegistryCliPayload {
  const type = args.get("type") ?? fail("Missing --type");
  const label = args.get("label") ?? fail("Missing --label");
  const description = args.get("description") ?? fail("Missing --description");
  const prompt = args.get("prompt");

  upsertCustomAgent(type.trim(), label.trim(), description.trim(), prompt?.trim() ?? null);
  return { ok: true };
}

function upsertModePrompt(args: Map<string, string>): RegistryCliPayload {
  const type = (args.get("type") ?? fail("Missing --type")).trim();
  const prompt = args.get("prompt") ?? "";
  if (!listAssignableAgentTypes().includes(type as ChannelAgentType)) {
    fail(`Unsupported agent type: ${type}`);
  }

  const existingPrompt = getAgentPromptOverride(type);
  const normalizedPrompt = prompt.trim();
  if (normalizedPrompt.length === 0) {
    clearAgentPromptOverride(type);
    return { ok: true, agentChanged: Boolean(existingPrompt) };
  }

  upsertAgentPromptOverride(type, normalizedPrompt);
  return { ok: true, agentChanged: existingPrompt?.prompt_text !== normalizedPrompt };
}

function deleteCustomAgentDefinition(args: Map<string, string>): RegistryCliPayload {
  const type = (args.get("type") ?? fail("Missing --type")).trim();
  const existing = getCustomAgent(type);
  if (!existing) {
    return failure(`Custom agent \`${type}\` was not found.`, {
      code: "CUSTOM_AGENT_NOT_FOUND",
      suggestion: "Refresh the agent catalog and retry. Built-in agent types cannot be deleted from the tray UI.",
    });
  }

  const attachedProjects = getAllProjects("").filter((project) => getEffectiveChannelAgentType(project.channel_id) === type);
  for (const project of attachedProjects) {
    if (getChannelAgentOverrideType(project.channel_id) === type) {
      clearChannelAgent(project.channel_id);
    }
    clearSession(project.channel_id);
  }

  removeAgentTypeFromWorkspaceProfiles(type);
  clearAgentPromptOverride(type);
  deleteCustomAgent(type);
  return { ok: true, clearedChannels: attachedProjects.length };
}

function clearAgentType(agentType: string): RegistryCliPayload {
  const normalized = agentType.trim().toLowerCase();
  if (!listAssignableAgentTypes().includes(normalized as ChannelAgentType)) {
    fail(`Unsupported agent type: ${agentType}`);
  }

  const attachedProjects = getAllProjects("").filter((project) => getEffectiveChannelAgentType(project.channel_id) === normalized);
  for (const project of attachedProjects) {
    if (getChannelAgentOverrideType(project.channel_id) === normalized) {
      clearChannelAgent(project.channel_id);
    }
    clearSession(project.channel_id);
  }

  removeAgentTypeFromWorkspaceProfiles(normalized);
  return { ok: true, clearedChannels: attachedProjects.length };
}

function clearAgent(channelId: string): RegistryCliPayload {
  clearChannelAgent(channelId);
  clearSession(channelId);
  return { ok: true };
}

function setAutoApproveFlag(channelId: string, value: string): RegistryCliPayload {
  setAutoApprove(channelId, value === "1" || value.toLowerCase() === "true");
  return { ok: true };
}

function clearStoredSession(channelId: string): RegistryCliPayload {
  clearSession(channelId);
  return { ok: true };
}

function removeRegistration(channelId: string): RegistryCliPayload {
  unregisterProject(channelId);
  return { ok: true };
}

function readProjectCommands(args: Map<string, string>): RegistryCliPayload {
  const channelId = args.get("channel-id") ?? fail("Missing --channel-id");
  const resolved = getRegisteredProjectOrFailure(channelId);
  if (!resolved.ok) {
    return resolved;
  }
  const projectPath = resolved.projectPath!;

  return {
    ok: true,
    projectPath,
    manifest: loadProjectCommandsManifest(projectPath) ?? {
      version: 1,
      commands: [],
    },
  };
}

function upsertProjectCommandDefinition(args: Map<string, string>): RegistryCliPayload {
  const channelId = args.get("channel-id") ?? fail("Missing --channel-id");
  const resolved = getRegisteredProjectOrFailure(channelId);
  if (!resolved.ok) {
    return resolved;
  }
  const projectPath = resolved.projectPath!;

  const commandId = (args.get("id") ?? fail("Missing --id")).trim();
  const label = (args.get("label") ?? fail("Missing --label")).trim();
  const description = args.get("description")?.trim() || undefined;
  const fields = parseJsonArrayArg(args.get("fields-json"), "--fields-json");

  const manifest = upsertProjectCommand(projectPath, {
    id: commandId,
    label,
    description,
    fields,
  } as never);

  return {
    ok: true,
    projectPath,
    manifest,
  };
}

function deleteProjectCommandDefinition(args: Map<string, string>): RegistryCliPayload {
  const channelId = args.get("channel-id") ?? fail("Missing --channel-id");
  const resolved = getRegisteredProjectOrFailure(channelId);
  if (!resolved.ok) {
    return resolved;
  }
  const projectPath = resolved.projectPath!;

  const commandId = (args.get("id") ?? fail("Missing --id")).trim();
  const manifest = deleteProjectCommand(projectPath, commandId);
  return {
    ok: true,
    projectPath,
    manifest,
  };
}

function runProjectCommand(args: Map<string, string>): RegistryCliPayload {
  const channelId = args.get("channel-id") ?? fail("Missing --channel-id");
  const resolved = getRegisteredProjectOrFailure(channelId);
  if (!resolved.ok) {
    return resolved;
  }
  const projectPath = resolved.projectPath!;

  const commandId = (args.get("id") ?? fail("Missing --id")).trim();
  const command = resolveProjectCommand(projectPath, commandId);
  if (!command) {
    return failure(`Project command \`${commandId}\` was not found.`, {
      code: "COMMAND_NOT_FOUND",
      suggestion: "Refresh the project commands manifest and retry.",
    });
  }

  const parsedArgs = validateProjectCommandArgs(command, parseJsonObjectArg(args.get("args-json"), "--args-json"));
  if (!parsedArgs.ok) {
    return failure(parsedArgs.error, {
      code: "COMMAND_ARGS_INVALID",
    });
  }

  const project = getProject(channelId);
  if (!project) {
    return failure(`No registered project was found for channel ${channelId}.`, {
      code: "PROJECT_NOT_FOUND",
    });
  }

  const enqueued = enqueueDiscordCommand(projectPath, {
    channelId,
    guildId: project.guild_id,
    userId: "desktop-ui",
    commandId,
    args: parsedArgs.args,
    attachments: [],
  });
  if (!enqueued) {
    return failure("This project does not expose a Discord transport contract yet.", {
      code: "TRANSPORT_NOT_FOUND",
      suggestion: "Create `.codex-discord/discord-transport.json` in the project first.",
    });
  }

  return {
    ok: true,
    projectPath,
  };
}

export function runRegistryCli(argv: string[]): RegistryCliPayload {
  const [command = "snapshot"] = argv;

  try {
    initDatabase(command === "snapshot" ? { readonly: true, fileMustExist: true } : undefined);
  } catch (error) {
    return handleInitDatabaseError(error, command);
  }

  const args = parseArgs(argv.slice(1));

  switch (command) {
    case "snapshot":
      return snapshot();
    case "connect-workspace":
      return connectWorkspace(args);
    case "set-agent":
      return setAgent(args.get("channel-id") ?? fail("Missing --channel-id"), args.get("agent-type") ?? fail("Missing --agent-type"));
    case "clear-agent":
      return clearAgent(args.get("channel-id") ?? fail("Missing --channel-id"));
    case "set-auto-approve":
      return setAutoApproveFlag(args.get("channel-id") ?? fail("Missing --channel-id"), args.get("value") ?? fail("Missing --value"));
    case "clear-session":
      return clearStoredSession(args.get("channel-id") ?? fail("Missing --channel-id"));
    case "remove-registration":
      return removeRegistration(args.get("channel-id") ?? fail("Missing --channel-id"));
    case "upsert-custom-agent":
      return upsertCustomAgentDefinition(args);
    case "upsert-mode-prompt":
      return upsertModePrompt(args);
    case "delete-custom-agent":
      return deleteCustomAgentDefinition(args);
    case "clear-agent-type":
      return clearAgentType(args.get("agent-type") ?? fail("Missing --agent-type"));
    case "commands-read":
      return readProjectCommands(args);
    case "commands-upsert":
      return upsertProjectCommandDefinition(args);
    case "commands-delete":
      return deleteProjectCommandDefinition(args);
    case "commands-run":
      return runProjectCommand(args);
    default:
      fail(`Unsupported command: ${command}`);
  }
}

function main(): void {
  const result = runRegistryCli(process.argv.slice(2));
  emit(result);
  if (!result.ok) {
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
