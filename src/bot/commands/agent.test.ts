import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  clearChannelAgent: vi.fn(),
  getChannelAgent: vi.fn(),
  getChannelAgentOverrideType: vi.fn(),
  getChannelAgentType: vi.fn(),
  getProject: vi.fn(),
  getSession: vi.fn(),
  getWorkspaceProfileForChannel: vi.fn(),
  upsertSession: vi.fn(),
}));

const registryMocks = vi.hoisted(() => ({
  assessProjectRegistration: vi.fn(),
}));

vi.mock("../../db/database.js", () => dbMocks);
vi.mock("../../desktop/registry.js", () => registryMocks);
vi.mock("../../codex/session-manager.js", () => ({
  sessionManager: {
    isActive: vi.fn(() => false),
  },
}));

import { data, execute } from "./agent.js";

describe("/agent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("exposes only status and clear as public Discord subcommands", () => {
    const command = data.toJSON();
    const subcommands = command.options?.map((option) => option.name) ?? [];

    expect(subcommands).toEqual(["status", "clear"]);
  });

  it("clears the channel override and resets the stored session when the effective mode changes", async () => {
    dbMocks.getChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "github-ai-review",
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
    dbMocks.getChannelAgentOverrideType.mockReturnValue("github-ai-review");
    dbMocks.getChannelAgentType.mockReturnValue("github-ai-review");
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

    const interaction = {
      channelId: "channel-1",
      guildId: "guild-1",
      options: {
        getSubcommand: vi.fn(() => "clear"),
      },
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    expect(dbMocks.clearChannelAgent).toHaveBeenCalledWith("channel-1");
    expect(dbMocks.upsertSession).toHaveBeenCalledWith("session-row-1", "channel-1", null, "idle");

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    expect(embed.data.title).toBe("Channel Override Cleared");
    expect(embed.data.description).toContain("Next task will start from a fresh Codex session using the workspace default mode.");
    expect(embed.data.description).toContain("If this workspace needs a specialized runtime later, switch it from the desktop UI.");
  });
});
