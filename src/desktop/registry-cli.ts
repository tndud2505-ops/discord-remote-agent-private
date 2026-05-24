import "dotenv/config";
import {
  clearChannelAgent,
  clearSession,
  deleteCustomAgent,
  getAllProjects,
  getChannelAgent,
  getCustomAgent,
  getProject,
  getProjectsByAgentType,
  getSession,
  initDatabase,
  registerProject,
  setAutoApprove,
  unregisterProject,
  upsertChannelAgent,
  upsertCustomAgent,
} from "../db/database.js";
import type { ChannelAgentType } from "../db/types.js";
import { listAssignableAgentTypes } from "../agents/catalog.js";
import { buildDesktopRegistrySnapshot, type DesktopRegistryRow } from "./registry.js";
import path from "node:path";
import { pathToFileURL } from "node:url";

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
      agent_type: agent?.agent_type ?? null,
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

function connectWorkspace(args: Map<string, string>): RegistryCliPayload {
  const channelId = args.get("channel-id") ?? fail("Missing --channel-id");
  const guildId = args.get("guild-id") ?? fail("Missing --guild-id");
  const projectPath = args.get("project-path") ?? fail("Missing --project-path");
  const requestedAgentType = parseAgentSelection(args.get("agent-type"));
  const freshSession = parseBooleanFlag(args.get("fresh-session"));

  const existingProject = getProject(channelId);
  const existingAgent = getChannelAgent(channelId);
  const projectChanged =
    !existingProject ||
    normalizeProjectPathForComparison(existingProject.project_path) !== normalizeProjectPathForComparison(projectPath);

  let agentChanged = false;
  registerProject(channelId, projectPath, guildId);

  if (requestedAgentType !== undefined) {
    const existingAgentType = existingAgent?.agent_type ?? null;
    agentChanged = existingAgentType !== requestedAgentType;

    if (requestedAgentType) {
      upsertChannelAgent(channelId, guildId, requestedAgentType);
    } else {
      clearChannelAgent(channelId);
    }
  }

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

  upsertCustomAgent(type.trim(), label.trim(), description.trim());
  return { ok: true };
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

  const attachedProjects = getProjectsByAgentType(type);
  for (const project of attachedProjects) {
    clearChannelAgent(project.channel_id);
    clearSession(project.channel_id);
  }

  deleteCustomAgent(type);
  return { ok: true, clearedChannels: attachedProjects.length };
}

function clearAgentType(agentType: string): RegistryCliPayload {
  const normalized = agentType.trim().toLowerCase();
  if (!listAssignableAgentTypes().includes(normalized as ChannelAgentType)) {
    fail(`Unsupported agent type: ${agentType}`);
  }

  const attachedProjects = getProjectsByAgentType(normalized);
  for (const project of attachedProjects) {
    clearChannelAgent(project.channel_id);
    clearSession(project.channel_id);
  }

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
    case "delete-custom-agent":
      return deleteCustomAgentDefinition(args);
    case "clear-agent-type":
      return clearAgentType(args.get("agent-type") ?? fail("Missing --agent-type"));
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
