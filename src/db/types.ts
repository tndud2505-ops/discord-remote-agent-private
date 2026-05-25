export type SessionStatus = "online" | "offline" | "waiting" | "idle";
export type ChannelAgentType = string;

export interface Project {
  channel_id: string;
  project_path: string;
  guild_id: string;
  auto_approve: number;
  created_at: string;
}

export interface Session {
  id: string;
  channel_id: string;
  session_id: string | null; // Codex thread ID
  status: SessionStatus;
  last_activity: string | null;
  created_at: string;
}

export interface ChannelAgent {
  channel_id: string;
  guild_id: string;
  agent_type: ChannelAgentType;
  created_at: string;
  updated_at: string;
}

export interface CustomAgent {
  type: ChannelAgentType;
  label: string;
  description: string;
  prompt_text: string | null;
  created_at: string;
  updated_at: string;
}

export interface AgentPromptOverride {
  type: ChannelAgentType;
  prompt_text: string;
  created_at: string;
  updated_at: string;
}

export interface WorkspaceProfile {
  workspace_key: string;
  project_path: string;
  label: string;
  default_agent_type: ChannelAgentType | null;
  allowed_agent_types: ChannelAgentType[];
  created_at: string;
  updated_at: string;
}
