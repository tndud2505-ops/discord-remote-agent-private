import Database from "better-sqlite3";
import path from "node:path";
import type {
  AgentPromptOverride,
  ChannelAgent,
  ChannelAgentType,
  CustomAgent,
  Project,
  Session,
  SessionStatus,
  WorkspaceProfile,
} from "./types.js";

const DB_PATH = path.join(process.cwd(), "data.db");

let db: Database.Database;
const GENERIC_AGENT_OVERRIDE = "generic";

export interface InitDatabaseOptions {
  readonly?: boolean;
  fileMustExist?: boolean;
}

function normalizeAgentType(value: unknown): ChannelAgentType | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

function normalizeWorkspaceKey(projectPath: string): string {
  return path
    .normalize(projectPath.trim())
    .replace(/[\\/]+$/, "")
    .toLowerCase();
}

function defaultWorkspaceLabel(projectPath: string): string {
  const trimmed = projectPath.trim().replace(/[\\/]+$/, "");
  const folderName = path.basename(trimmed);
  return folderName || trimmed;
}

function normalizeWorkspaceAllowedAgentTypes(agentTypes: readonly string[] | null | undefined): ChannelAgentType[] {
  if (!Array.isArray(agentTypes)) return [];

  const seen = new Set<string>();
  const allowed: ChannelAgentType[] = [];
  for (const agentType of agentTypes) {
    const normalized = normalizeAgentType(agentType);
    if (!normalized || normalized === GENERIC_AGENT_OVERRIDE || seen.has(normalized)) {
      continue;
    }
    seen.add(normalized);
    allowed.push(normalized);
  }
  return allowed;
}

function parseWorkspaceAllowedAgentTypes(value: unknown): ChannelAgentType[] {
  if (typeof value !== "string" || value.trim() === "") {
    return [];
  }

  try {
    const payload = JSON.parse(value);
    return normalizeWorkspaceAllowedAgentTypes(Array.isArray(payload) ? payload : []);
  } catch {
    return [];
  }
}

function mapWorkspaceProfileRow(
  row: {
    workspace_key: string;
    project_path: string;
    label: string;
    default_agent_type: string | null;
    allowed_agent_types_json: string | null;
    created_at: string;
    updated_at: string;
  } | undefined,
): WorkspaceProfile | undefined {
  if (!row) return undefined;

  return {
    workspace_key: row.workspace_key,
    project_path: row.project_path,
    label: row.label,
    default_agent_type: normalizeAgentType(row.default_agent_type),
    allowed_agent_types: parseWorkspaceAllowedAgentTypes(row.allowed_agent_types_json),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function initDatabase(options: InitDatabaseOptions = {}): void {
  db = new Database(DB_PATH, {
    readonly: options.readonly === true,
    fileMustExist: options.fileMustExist === true,
  });
  db.pragma("foreign_keys = ON");

  if (options.readonly) {
    return;
  }

  db.pragma("journal_mode = WAL");

  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      channel_id TEXT PRIMARY KEY,
      project_path TEXT NOT NULL,
      guild_id TEXT NOT NULL,
      auto_approve INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      channel_id TEXT REFERENCES projects(channel_id) ON DELETE CASCADE,
      session_id TEXT,
      status TEXT DEFAULT 'offline',
      last_activity TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS channel_agents (
      channel_id TEXT PRIMARY KEY,
      guild_id TEXT NOT NULL,
      agent_type TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS custom_agents (
      type TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      description TEXT NOT NULL,
      prompt_text TEXT,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS agent_prompt_overrides (
      type TEXT PRIMARY KEY,
      prompt_text TEXT NOT NULL,
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS workspace_profiles (
      workspace_key TEXT PRIMARY KEY,
      project_path TEXT NOT NULL,
      label TEXT NOT NULL,
      default_agent_type TEXT,
      allowed_agent_types_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_channel_agents_guild_id
      ON channel_agents(guild_id);
  `);

  try {
    db.exec(`
      ALTER TABLE custom_agents ADD COLUMN prompt_text TEXT;
    `);
  } catch {}

  try {
    db.exec(`
    DELETE FROM sessions
    WHERE rowid NOT IN (
      SELECT rowid FROM (
        SELECT
          rowid,
          ROW_NUMBER() OVER (
            PARTITION BY channel_id
            ORDER BY datetime(COALESCE(last_activity, created_at)) DESC, rowid DESC
          ) AS rn
        FROM sessions
      )
      WHERE rn = 1
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_sessions_channel_id_unique
      ON sessions(channel_id);
    `);
  } catch {}
}

// Project queries
export function registerProject(
  channelId: string,
  projectPath: string,
  guildId: string,
): void {
  const stmt = db.prepare(`
    INSERT INTO projects (channel_id, project_path, guild_id)
    VALUES (?, ?, ?)
    ON CONFLICT(channel_id) DO UPDATE SET
      project_path = excluded.project_path,
      guild_id = excluded.guild_id
  `);
  stmt.run(channelId, projectPath, guildId);
  ensureWorkspaceProfile(projectPath);
}

export function unregisterProject(channelId: string): void {
  db.prepare("DELETE FROM sessions WHERE channel_id = ?").run(channelId);
  db.prepare("DELETE FROM channel_agents WHERE channel_id = ?").run(channelId);
  db.prepare("DELETE FROM projects WHERE channel_id = ?").run(channelId);
}

export function getProject(channelId: string): Project | undefined {
  return db
    .prepare("SELECT * FROM projects WHERE channel_id = ?")
    .get(channelId) as Project | undefined;
}

export function getAllProjects(guildId: string): Project[] {
  if (guildId === "") {
    return db
      .prepare("SELECT * FROM projects ORDER BY datetime(created_at) ASC")
      .all() as Project[];
  }
  return db
    .prepare("SELECT * FROM projects WHERE guild_id = ?")
    .all(guildId) as Project[];
}

export function getProjectsByAgentType(agentType: ChannelAgentType): Project[] {
  return getAllProjects("")
    .filter((project) => getEffectiveChannelAgentType(project.channel_id) === agentType)
    .sort((left, right) => Date.parse(left.created_at) - Date.parse(right.created_at));
}

export function upsertChannelAgent(
  channelId: string,
  guildId: string,
  agentType: ChannelAgentType,
): ChannelAgent {
  db.prepare(`
    INSERT INTO channel_agents (channel_id, guild_id, agent_type, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(channel_id) DO UPDATE SET
      guild_id = excluded.guild_id,
      agent_type = excluded.agent_type,
      updated_at = datetime('now')
  `).run(channelId, guildId, agentType);

  return getChannelAgent(channelId)!;
}

export function clearChannelAgent(channelId: string): void {
  db.prepare("DELETE FROM channel_agents WHERE channel_id = ?").run(channelId);
}

export function getChannelAgent(channelId: string): ChannelAgent | undefined {
  return db
    .prepare("SELECT * FROM channel_agents WHERE channel_id = ?")
    .get(channelId) as ChannelAgent | undefined;
}

export function getChannelAgentType(channelId: string): ChannelAgentType | null {
  return getEffectiveChannelAgentType(channelId);
}

export function getChannelAgentOverrideType(channelId: string): ChannelAgentType | null {
  const agent = getChannelAgent(channelId);
  return normalizeAgentType(agent?.agent_type);
}

export function getEffectiveChannelAgentType(channelId: string): ChannelAgentType | null {
  const overrideAgentType = getChannelAgentOverrideType(channelId);
  if (overrideAgentType === GENERIC_AGENT_OVERRIDE) {
    return null;
  }
  if (overrideAgentType) {
    return overrideAgentType;
  }

  const workspaceProfile = getWorkspaceProfileForChannel(channelId);
  return workspaceProfile?.default_agent_type ?? null;
}

export function upsertCustomAgent(
  type: ChannelAgentType,
  label: string,
  description: string,
  promptText?: string | null,
): CustomAgent {
  db.prepare(`
    INSERT INTO custom_agents (type, label, description, prompt_text, updated_at)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(type) DO UPDATE SET
      label = excluded.label,
      description = excluded.description,
      prompt_text = excluded.prompt_text,
      updated_at = datetime('now')
  `).run(type, label, description, normalizePromptText(promptText));

  return getCustomAgent(type)!;
}

export function getCustomAgent(type: ChannelAgentType): CustomAgent | undefined {
  return db
    .prepare("SELECT * FROM custom_agents WHERE type = ?")
    .get(type) as CustomAgent | undefined;
}

export function listCustomAgents(): CustomAgent[] {
  return db
    .prepare("SELECT * FROM custom_agents ORDER BY lower(label) ASC, lower(type) ASC")
    .all() as CustomAgent[];
}

export function deleteCustomAgent(type: ChannelAgentType): boolean {
  const result = db
    .prepare("DELETE FROM custom_agents WHERE type = ?")
    .run(type);
  return result.changes > 0;
}

function normalizePromptText(value: string | null | undefined): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

export function upsertAgentPromptOverride(
  type: ChannelAgentType,
  promptText: string | null | undefined,
): AgentPromptOverride | undefined {
  const normalizedPrompt = normalizePromptText(promptText);
  if (!normalizedPrompt) {
    clearAgentPromptOverride(type);
    return undefined;
  }

  db.prepare(`
    INSERT INTO agent_prompt_overrides (type, prompt_text, updated_at)
    VALUES (?, ?, datetime('now'))
    ON CONFLICT(type) DO UPDATE SET
      prompt_text = excluded.prompt_text,
      updated_at = datetime('now')
  `).run(type, normalizedPrompt);

  return getAgentPromptOverride(type);
}

export function getAgentPromptOverride(type: ChannelAgentType): AgentPromptOverride | undefined {
  return db
    .prepare("SELECT * FROM agent_prompt_overrides WHERE type = ?")
    .get(type) as AgentPromptOverride | undefined;
}

export function clearAgentPromptOverride(type: ChannelAgentType): boolean {
  const result = db
    .prepare("DELETE FROM agent_prompt_overrides WHERE type = ?")
    .run(type);
  return result.changes > 0;
}

export function setAutoApprove(
  channelId: string,
  autoApprove: boolean,
): void {
  db.prepare("UPDATE projects SET auto_approve = ? WHERE channel_id = ?").run(
    autoApprove ? 1 : 0,
    channelId,
  );
}

export function ensureWorkspaceProfile(projectPath: string): WorkspaceProfile {
  const existing = getWorkspaceProfile(projectPath);
  if (existing) {
    return existing;
  }

  const workspaceKey = normalizeWorkspaceKey(projectPath);
  const label = defaultWorkspaceLabel(projectPath);

  db.prepare(`
    INSERT INTO workspace_profiles (
      workspace_key,
      project_path,
      label,
      default_agent_type,
      allowed_agent_types_json,
      updated_at
    )
    VALUES (?, ?, ?, NULL, '[]', datetime('now'))
  `).run(workspaceKey, projectPath.trim(), label);

  return getWorkspaceProfile(projectPath)!;
}

export function getWorkspaceProfile(projectPath: string): WorkspaceProfile | undefined {
  const workspaceKey = normalizeWorkspaceKey(projectPath);
  return mapWorkspaceProfileRow(
    db.prepare("SELECT * FROM workspace_profiles WHERE workspace_key = ?").get(workspaceKey) as
      | {
          workspace_key: string;
          project_path: string;
          label: string;
          default_agent_type: string | null;
          allowed_agent_types_json: string | null;
          created_at: string;
          updated_at: string;
        }
      | undefined,
  );
}

export function getWorkspaceProfileForChannel(channelId: string): WorkspaceProfile | undefined {
  const project = getProject(channelId);
  if (!project) return undefined;
  return getWorkspaceProfile(project.project_path);
}

export function upsertWorkspaceProfile(
  projectPath: string,
  updates: {
    label?: string;
    defaultAgentType?: ChannelAgentType | null;
    allowedAgentTypes?: readonly string[] | null;
  },
): WorkspaceProfile {
  const existing = ensureWorkspaceProfile(projectPath);
  const defaultAgentType = Object.prototype.hasOwnProperty.call(updates, "defaultAgentType")
    ? normalizeAgentType(updates.defaultAgentType) === GENERIC_AGENT_OVERRIDE
      ? null
      : normalizeAgentType(updates.defaultAgentType)
    : existing.default_agent_type;
  const allowedAgentTypes = Object.prototype.hasOwnProperty.call(updates, "allowedAgentTypes")
    ? normalizeWorkspaceAllowedAgentTypes(updates.allowedAgentTypes ?? [])
    : existing.allowed_agent_types;
  const nextLabel = typeof updates.label === "string" && updates.label.trim().length > 0
    ? updates.label.trim()
    : existing.label;
  const workspaceKey = normalizeWorkspaceKey(projectPath);

  db.prepare(`
    INSERT INTO workspace_profiles (
      workspace_key,
      project_path,
      label,
      default_agent_type,
      allowed_agent_types_json,
      updated_at
    )
    VALUES (?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(workspace_key) DO UPDATE SET
      project_path = excluded.project_path,
      label = excluded.label,
      default_agent_type = excluded.default_agent_type,
      allowed_agent_types_json = excluded.allowed_agent_types_json,
      updated_at = datetime('now')
  `).run(
    workspaceKey,
    projectPath.trim(),
    nextLabel,
    defaultAgentType,
    JSON.stringify(allowedAgentTypes),
  );

  return getWorkspaceProfile(projectPath)!;
}

export function clearWorkspaceDefaultAgentType(projectPath: string): void {
  const existing = getWorkspaceProfile(projectPath);
  if (!existing) return;

  upsertWorkspaceProfile(projectPath, {
    defaultAgentType: null,
    allowedAgentTypes: existing.allowed_agent_types.filter((agentType) =>
      agentType !== existing.default_agent_type,
    ),
  });
}

export function removeAgentTypeFromWorkspaceProfiles(agentType: ChannelAgentType): void {
  for (const row of db.prepare("SELECT project_path FROM workspace_profiles").all() as Array<{ project_path: string }>) {
    const existing = getWorkspaceProfile(row.project_path);
    if (!existing) continue;
    if (existing.default_agent_type !== agentType && !existing.allowed_agent_types.includes(agentType)) {
      continue;
    }

    upsertWorkspaceProfile(row.project_path, {
      defaultAgentType: existing.default_agent_type === agentType ? null : existing.default_agent_type,
      allowedAgentTypes: existing.allowed_agent_types.filter((value) => value !== agentType),
    });
  }
}

// Session queries
export function upsertSession(
  id: string,
  channelId: string,
  sessionId: string | null,
  status: SessionStatus,
): void {
  const stmt = db.prepare(`
    INSERT INTO sessions (id, channel_id, session_id, status, last_activity)
    VALUES (?, ?, ?, ?, datetime('now'))
    ON CONFLICT(channel_id) DO UPDATE SET
      session_id = excluded.session_id,
      status = excluded.status,
      last_activity = datetime('now')
  `);
  stmt.run(id, channelId, sessionId, status);
}

export function getSession(channelId: string): Session | undefined {
  return db
    .prepare(
      "SELECT * FROM sessions WHERE channel_id = ? ORDER BY datetime(COALESCE(last_activity, created_at)) DESC LIMIT 1",
    )
    .get(channelId) as Session | undefined;
}

export function updateSessionStatus(
  channelId: string,
  status: SessionStatus,
): void {
  db.prepare(
    "UPDATE sessions SET status = ?, last_activity = datetime('now') WHERE channel_id = ?",
  ).run(status, channelId);
}

export function clearSession(channelId: string): void {
  const existing = getSession(channelId);
  if (!existing) return;
  upsertSession(existing.id, channelId, null, "idle");
}

