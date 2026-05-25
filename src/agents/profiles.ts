import {
  BUILT_IN_AGENT_TYPES,
  getAgentCatalogEntry,
  listBuiltInAgentCatalog,
  type BuiltInAgentType,
} from "./catalog.js";
import type { ChannelAgentType } from "../db/types.js";

export interface AgentProfile {
  type: ChannelAgentType;
  label: string;
  description: string;
  allowsMessageTasks: boolean;
  promptLines: string[];
}

export const PRIMARY_AGENT_TYPES: BuiltInAgentType[] = [...BUILT_IN_AGENT_TYPES];

export const AGENT_PROFILES: Record<BuiltInAgentType, AgentProfile> = listBuiltInAgentCatalog().reduce(
  (profiles, agent) => {
    profiles[agent.type as BuiltInAgentType] = {
      type: agent.type,
      label: agent.label,
      description: agent.description,
      allowsMessageTasks: agent.allowsMessageTasks,
      promptLines: agent.promptLines,
    };
    return profiles;
  },
  {} as Record<BuiltInAgentType, AgentProfile>,
);

export function getAgentProfile(agentType: ChannelAgentType): AgentProfile {
  const entry = getAgentCatalogEntry(agentType);
  if (!entry) {
    return {
      type: agentType,
      label: agentType,
      description: `Custom agent \`${agentType}\` is no longer defined. Restore it from the desktop UI or switch the channel back to generic mode.`,
      allowsMessageTasks: true,
      promptLines: [
        `You are the ${agentType} agent for this channel.`,
        "This agent type no longer has a saved catalog definition, so continue conservatively.",
        "Inspect the project docs and user request carefully before acting.",
        "Ask for explicit approval through request_user_input before risky, destructive, or unclear actions.",
      ],
    };
  }

  return {
    type: entry.type,
    label: entry.label,
    description: entry.description,
    allowsMessageTasks: entry.allowsMessageTasks,
    promptLines: entry.promptLines,
  };
}
