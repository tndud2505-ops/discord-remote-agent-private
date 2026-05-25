import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  clearChannelAgent: vi.fn(),
  getAgentPromptOverride: vi.fn(() => undefined),
  getChannelAgent: vi.fn(),
  getChannelAgentOverrideType: vi.fn(),
  getChannelAgentType: vi.fn(),
  getCustomAgent: vi.fn(),
  getProject: vi.fn(),
  getSession: vi.fn(),
  getWorkspaceProfileForChannel: vi.fn(),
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
    dbMocks.getAgentPromptOverride.mockReset();
    dbMocks.getAgentPromptOverride.mockReturnValue(undefined);
    dbMocks.listCustomAgents.mockReset();
    dbMocks.listCustomAgents.mockReturnValue([]);
    dbMocks.getChannelAgentOverrideType.mockReset();
    dbMocks.getChannelAgentType.mockReset();
    dbMocks.getProject.mockReturnValue({
      channel_id: "channel-1",
      project_path: "C:\\DeVelop\\KIWOM",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    dbMocks.getWorkspaceProfileForChannel.mockReturnValue({
      workspace_key: "c:\\develop\\kiwom",
      project_path: "C:\\DeVelop\\KIWOM",
      label: "KIWOM",
      default_agent_type: "kiwoom",
      allowed_agent_types: ["kiwoom"],
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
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
    dbMocks.getChannelAgentType.mockReturnValue("kiwoom");
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: "kiwoom",
      channelOverrideAgentType: "kiwoom",
      effectiveAgentType: "kiwoom",
      availableAgentTypes: ["kiwoom"],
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
    dbMocks.getChannelAgentOverrideType.mockReturnValue("kiwoom");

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
    dbMocks.getChannelAgentOverrideType.mockReturnValue("used-market-full");
    dbMocks.getChannelAgentType.mockReturnValue("used-market-full");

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
    dbMocks.getChannelAgentOverrideType.mockReturnValue("used-market-full");
    dbMocks.getChannelAgentType.mockReturnValue("used-market-full");
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: "kiwoom",
      channelOverrideAgentType: "github-ai-review",
      effectiveAgentType: "github-ai-review",
      availableAgentTypes: ["kiwoom", "github-ai-review"],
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
    expect(embed.data.description).toContain("Effective mode: **github-ai-review mode selected**");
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
    dbMocks.getAgentPromptOverride.mockReset();
    dbMocks.getAgentPromptOverride.mockReturnValue(undefined);
    dbMocks.listCustomAgents.mockReset();
    dbMocks.listCustomAgents.mockReturnValue([]);
    dbMocks.getChannelAgentOverrideType.mockReset();
    dbMocks.getChannelAgentType.mockReset();
    dbMocks.getProject.mockReturnValue({
      channel_id: "channel-1",
      project_path: "C:\\DeVelop\\KIWOM",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    dbMocks.getWorkspaceProfileForChannel.mockReturnValue({
      workspace_key: "c:\\develop\\kiwom",
      project_path: "C:\\DeVelop\\KIWOM",
      label: "KIWOM",
      default_agent_type: "kiwoom",
      allowed_agent_types: ["kiwoom", "github-ai-review"],
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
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
      agent_type: "github-ai-review",
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
    dbMocks.getChannelAgentOverrideType.mockReturnValue("github-ai-review");
    dbMocks.getChannelAgentType.mockReturnValue("github-ai-review");
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: "kiwoom",
      channelOverrideAgentType: null,
      effectiveAgentType: "kiwoom",
      availableAgentTypes: ["kiwoom", "github-ai-review"],
      selectedAgentType: "kiwoom",
      assignedMode: {
        title: "Workspace default mode",
        summary: "This channel now inherits the workspace default mode.",
      },
      modeAlignment: {
        state: "aligned",
        title: "Aligned: kiwoom mode fits this workspace",
        summary: "The workspace default already matches the strongest runtime signals.",
      },
      readiness: {
        level: "native-control-plane",
        title: "Project-native control plane detected",
        summary: "Workspace default summary",
        signalsSummary: "Signals detected: Kiwom Auto Trader hints: docs/process/DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md.",
        nextSteps: ["Use the runtime root first."],
      },
      warnings: [],
      bestMatch: null,
      recommendedAction: null,
      nextAction: "Keep using the workspace default mode for this channel.",
      starterPrompt: "check the runtime status and summarize what this workspace controls",
      starterPromptReason: "The workspace already has a default runtime.",
    });

    const interaction = createClearInteraction();
    await execute(interaction);

    expect(dbMocks.clearChannelAgent).toHaveBeenCalledWith("channel-1");
    expect(dbMocks.upsertSession).toHaveBeenCalledWith("session-row-1", "channel-1", null, "idle");

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    expect(embed.data.title).toBe("Channel Override Cleared");
    expect(embed.data.description).toContain("Effective mode: **Workspace default mode**");
    expect(embed.data.description).toContain("Workspace signals: Signals detected: Kiwom Auto Trader hints:");
    expect(embed.data.description).toContain("Next task will start from a fresh Codex session using the workspace default mode.");
    expect(embed.data.description).toContain("First Discord message to try: `check the runtime status and summarize what this workspace controls`");
  });
});

describe("/agent list", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getCustomAgent.mockReset();
    dbMocks.getCustomAgent.mockReturnValue(undefined);
    dbMocks.getAgentPromptOverride.mockReset();
    dbMocks.getAgentPromptOverride.mockReturnValue(undefined);
    dbMocks.listCustomAgents.mockReset();
    dbMocks.listCustomAgents.mockReturnValue([
      {
        type: "git-issue-research",
        label: "Git Issue Research",
        description: "Trace issue context, commits, and related discussion.",
        created_at: new Date(0).toISOString(),
        updated_at: new Date(0).toISOString(),
      },
      {
        type: "stock-trading",
        label: "Stock Trading",
        description: "Broker integration and trading dashboard workflow.",
        created_at: new Date(0).toISOString(),
        updated_at: new Date(0).toISOString(),
      },
    ]);
    dbMocks.getProject.mockReturnValue({
      channel_id: "channel-1",
      project_path: "C:\\Projects\\git",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    dbMocks.getChannelAgentOverrideType.mockReturnValue(null);
    dbMocks.getChannelAgentType.mockReturnValue("github-ai-review");
    dbMocks.getWorkspaceProfileForChannel.mockReturnValue({
      workspace_key: "c:\\projects\\git",
      project_path: "C:\\Projects\\git",
      label: "git",
      default_agent_type: "github-ai-review",
      allowed_agent_types: ["github-ai-review", "git-issue-research"],
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: "github-ai-review",
      channelOverrideAgentType: null,
      effectiveAgentType: "github-ai-review",
      availableAgentTypes: ["github-ai-review", "git-issue-research"],
      selectedAgentType: "github-ai-review",
      assignedMode: {
        title: "Workspace default mode",
        summary: "This channel inherits the workspace default mode.",
      },
      modeAlignment: {
        state: "aligned",
        title: "Aligned: github-ai-review fits this workspace",
        summary: "Workspace and current mode agree.",
      },
      readiness: {
        level: "guided",
        title: "Light project guidance detected",
        summary: "Guided",
        signalsSummary: "Signals detected: README.md detected.",
        nextSteps: ["Use the default mode."],
      },
      warnings: [],
      bestMatch: null,
      recommendedAction: null,
      nextAction: "Keep using the workspace default mode.",
    });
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

  it("filters the visible agent list down to the current workspace allowance", async () => {
    const interaction = createListInteraction();
    await execute(interaction);

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    expect(embed.data.title).toBe("Available Modes For This Workspace");
    expect(embed.data.description).toContain("Only the specialized modes allowed for this workspace are shown below.");
    expect(embed.data.description).toContain("`github-ai-review`  **GitHub AI Review**");
    expect(embed.data.description).toContain("`git-issue-research`  **Git Issue Research**");
    expect(embed.data.description).not.toContain("`stock-trading`");
    expect(embed.data.description).not.toContain("`kiwoom`");
    expect(embed.data.description).not.toContain("`generic`");
  });
});
