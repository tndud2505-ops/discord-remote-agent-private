import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  clearChannelAgent: vi.fn(),
  getChannelAgent: vi.fn(),
  getCustomAgent: vi.fn(),
  getProject: vi.fn(),
  getSession: vi.fn(),
  listCustomAgents: vi.fn(() => []),
  upsertChannelAgent: vi.fn(),
  upsertSession: vi.fn(),
}));

const registryMocks = vi.hoisted(() => ({
  assessProjectRegistration: vi.fn(),
}));

vi.mock("../../db/database.js", () => dbMocks);

vi.mock("../../desktop/registry.js", () => ({
  ...registryMocks,
}));

vi.mock("../../codex/session-manager.js", () => ({
  sessionManager: {
    isActive: vi.fn(() => false),
  },
}));

import { data, execute } from "./agent.js";

function createInteraction(agentType: string) {
  return {
    channelId: "channel-1",
    guildId: "guild-1",
    options: {
      getSubcommand: vi.fn(() => "set"),
      getString: vi.fn(() => agentType),
    },
    editReply: vi.fn(),
  } as any;
}

function createClearInteraction() {
  return {
    channelId: "channel-1",
    guildId: "guild-1",
    options: {
      getSubcommand: vi.fn(() => "clear"),
    },
    editReply: vi.fn(),
  } as any;
}

function createListInteraction() {
  return {
    channelId: "channel-1",
    guildId: "guild-1",
    options: {
      getSubcommand: vi.fn(() => "list"),
    },
    editReply: vi.fn(),
  } as any;
}

describe("/agent set", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getCustomAgent.mockReset();
    dbMocks.getCustomAgent.mockReturnValue(undefined);
    dbMocks.listCustomAgents.mockReset();
    dbMocks.listCustomAgents.mockReturnValue([]);
    dbMocks.getProject.mockReturnValue({
      channel_id: "channel-1",
      project_path: "C:\\DeVelop\\KIWOM",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    dbMocks.getSession.mockReturnValue({
      id: "session-row-1",
      channel_id: "channel-1",
      session_id: "thread-1",
      status: "idle",
      last_activity: null,
      created_at: new Date(0).toISOString(),
    });
    dbMocks.upsertChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "kiwoom",
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
    registryMocks.assessProjectRegistration.mockReturnValue({
      selectedAgentType: "kiwoom",
      assignedMode: {
        title: "kiwoom mode selected",
        summary: "Discord is set to the kiwoom runtime for this channel.",
      },
      modeAlignment: {
        state: "aligned",
        title: "Aligned: Kiwom Auto Trader matches the workspace",
        summary: "The selected specialized runtime lines up with the strongest workspace signals.",
      },
      readiness: {
        level: "native-control-plane",
        title: "Project-native control plane detected",
        summary: "Control plane summary",
        signalsSummary: "Signals detected: Kiwom Auto Trader hints: docs/process/DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md, scripts/discord_autotrade_ops.ps1, platform/api/web_shell_service.py; README.md detected; no stable package scripts detected.",
        nextSteps: ["Use the runtime root first."],
      },
      warnings: [],
      bestMatch: {
        type: "kiwoom",
      },
      recommendedAction: null,
      nextAction: "Keep using this channel mode as-is.",
      starterPrompt: "check the runtime status and summarize what this workspace controls",
      starterPromptReason: "This matches a project-native runtime, so start with a status-oriented prompt.",
    });
  });

  it("preserves the Codex thread when the selected role is unchanged", async () => {
    dbMocks.getChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "kiwoom",
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });

    await execute(createInteraction("kiwoom"));

    expect(dbMocks.upsertSession).not.toHaveBeenCalled();
  });

  it("clears the stored thread when the role changes", async () => {
    dbMocks.getChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "used-market-full",
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });

    await execute(createInteraction("kiwoom"));

    expect(dbMocks.upsertSession).toHaveBeenCalledWith("session-row-1", "channel-1", null, "idle");
  });

  it("warns immediately when the selected role still does not match the workspace", async () => {
    dbMocks.getChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "used-market-full",
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
    registryMocks.assessProjectRegistration.mockReturnValue({
      selectedAgentType: "github-ai-review",
      assignedMode: {
        title: "github-ai-review mode selected",
        summary: "Discord is set to the github-ai-review runtime for this channel.",
      },
      modeAlignment: {
        state: "mismatch",
        title: "Mismatch: stronger kiwoom workspace fit detected",
        summary: "The channel mode and the strongest workspace signals disagree.",
      },
      readiness: {
        level: "native-control-plane",
        title: "Project-native control plane detected",
        summary: "Control plane summary",
        signalsSummary: "Signals detected: Kiwom Auto Trader hints: docs/process/DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md, scripts/discord_autotrade_ops.ps1, platform/api/web_shell_service.py; README.md detected; no stable package scripts detected.",
        nextSteps: ["Use the runtime root first."],
      },
      warnings: [
        "Selected agent `github-ai-review` does not match the strongest workspace signals. Suggested agent: `kiwoom`.",
      ],
      bestMatch: {
        type: "kiwoom",
      },
      recommendedAction: {
        type: "set-agent",
        title: "Switch to kiwoom",
        summary: "Replace the selected agent.",
        agentType: "kiwoom",
      },
      nextAction: "Switch this channel to `kiwoom` mode so Discord follows the workspace's detected runtime.",
    });
    dbMocks.upsertChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "github-ai-review",
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });

    const interaction = createInteraction("github-ai-review");
    await execute(interaction);

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    expect(embed.data.description).toContain("Mode fit: **Mismatch: stronger kiwoom workspace fit detected**");
    expect(embed.data.description).toContain("Assigned mode: **github-ai-review mode selected**");
    expect(embed.data.description).toContain("Workspace signals: Signals detected: Kiwom Auto Trader hints:");
    expect(embed.data.description).toContain("The channel mode and the strongest workspace signals disagree.");
    expect(embed.data.description).toContain("Workspace warning:");
    expect(embed.data.description).toContain("Why this fix helps: Replace the selected agent.");
    expect(embed.data.description).toContain("Next action: Switch this channel to `kiwoom` mode so Discord follows the workspace's detected runtime.");
    expect(embed.data.description).toContain("Do this now: run `/agent set type:kiwoom`");
    expect(embed.data.description).toContain("First Discord message to try: `check the runtime status and summarize what this workspace controls`");
  });
});

describe("/agent clear", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getCustomAgent.mockReset();
    dbMocks.getCustomAgent.mockReturnValue(undefined);
    dbMocks.listCustomAgents.mockReset();
    dbMocks.listCustomAgents.mockReturnValue([]);
    dbMocks.getProject.mockReturnValue({
      channel_id: "channel-1",
      project_path: "C:\\DeVelop\\KIWOM",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    dbMocks.getSession.mockReturnValue({
      id: "session-row-1",
      channel_id: "channel-1",
      session_id: "thread-1",
      status: "idle",
      last_activity: null,
      created_at: new Date(0).toISOString(),
    });
  });

  it("returns the channel to generic mode and clears the saved specialized thread", async () => {
    dbMocks.getChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "kiwoom",
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
    registryMocks.assessProjectRegistration.mockReturnValue({
      selectedAgentType: null,
      assignedMode: {
        title: "Generic mode",
        summary: "Generic mode is the safest default for ordinary repos with no specialized runtime contract.",
      },
      modeAlignment: {
        state: "aligned",
        title: "Aligned: generic mode fits this workspace",
        summary: "Generic mode is the right default for this workspace today.",
      },
      readiness: {
        level: "generic",
        title: "Generic project: usable with zero custom integration",
        summary: "Generic summary",
        signalsSummary: "Signals detected: no specialized runtime files detected; no README.md detected; no stable package scripts detected.",
        nextSteps: ["Send a normal message."],
      },
      warnings: [],
      bestMatch: null,
      recommendedAction: null,
      nextAction: "Keep Generic mode and start using the project immediately from Discord.",
      starterPrompt: "analyze this project and tell me the main entrypoints",
      starterPromptReason: "This is a safe first message for a normal repo with no custom runtime.",
    });

    const interaction = createClearInteraction();
    await execute(interaction);

    expect(dbMocks.clearChannelAgent).toHaveBeenCalledWith("channel-1");
    expect(dbMocks.upsertSession).toHaveBeenCalledWith("session-row-1", "channel-1", null, "idle");

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    expect(embed.data.title).toBe("Agent Role Cleared");
    expect(embed.data.description).toContain("Assigned mode: **Generic mode**");
    expect(embed.data.description).toContain("Workspace signals: Signals detected: no specialized runtime files detected");
    expect(embed.data.description).toContain("Next task will start from a fresh Codex session in generic mode.");
    expect(embed.data.description).toContain("First Discord message to try: `analyze this project and tell me the main entrypoints`");
  });
});

describe("/agent list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getCustomAgent.mockReset();
    dbMocks.getCustomAgent.mockReturnValue(undefined);
    dbMocks.listCustomAgents.mockReset();
    dbMocks.listCustomAgents.mockReturnValue([]);
  });

  it("uses autocomplete instead of a hardcoded slash-choice list for agent types", () => {
    const command = data.toJSON();
    const setSubcommand = command.options?.find((option) => option.type === 1 && option.name === "set");
    const typeOption = setSubcommand && "options" in setSubcommand
      ? setSubcommand.options?.find((option) => option.name === "type")
      : null;

    expect(typeOption && "autocomplete" in typeOption ? typeOption.autocomplete : false).toBe(true);
    expect(typeOption && "choices" in typeOption ? typeOption.choices ?? [] : []).toEqual([]);
  });

  it("describes generic mode as the default and specialized roles as opt-in", async () => {
    const interaction = createListInteraction();
    await execute(interaction);

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    expect(embed.data.title).toBe("Available Channel Modes");
    expect(embed.data.description).toContain("`generic`  **Default for normal repos**");
    expect(embed.data.description).toContain("No custom integration is required.");
    expect(embed.data.description).toContain("Choose a specialized mode only when the workspace clearly has its own runtime contract");
    expect(embed.data.description).toContain("If you are unsure, stay generic");
  });
});
