import Database from "better-sqlite3";
import path from "node:path";
import type {
  ChannelAgent,
  ChannelAgentType,
  CustomAgent,
  Project,
  Session,
  SessionStatus,
} from "./types.js";

const DB_PATH = path.join(process.cwd(), "data.db");

let db: Database.Database;

export interface InitDatabaseOptions {
  readonly?: boolean;
  fileMustExist?: boolean;
}

function normalizeAgentType(value: unknown): ChannelAgentType | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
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
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_channel_agents_guild_id
      ON channel_agents(guild_id);
  `);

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
  return db
    .prepare(`
      SELECT p.*
      FROM projects p
      JOIN channel_agents ca ON ca.channel_id = p.channel_id
      WHERE ca.agent_type = ?
      ORDER BY datetime(p.created_at) ASC
    `)
    .all(agentType) as Project[];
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
  const agent = getChannelAgent(channelId);
  return normalizeAgentType(agent?.agent_type);
}

export function upsertCustomAgent(
  type: ChannelAgentType,
  label: string,
  description: string,
): CustomAgent {
  db.prepare(`
    INSERT INTO custom_agents (type, label, description, updated_at)
    VALUES (?, ?, ?, datetime('now'))
    ON CONFLICT(type) DO UPDATE SET
      label = excluded.label,
      description = excluded.description,
      updated_at = datetime('now')
  `).run(type, label, description);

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

export function setAutoApprove(
  channelId: string,
  autoApprove: boolean,
): void {
  db.prepare("UPDATE projects SET auto_approve = ? WHERE channel_id = ?").run(
    autoApprove ? 1 : 0,
    channelId,
  );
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

