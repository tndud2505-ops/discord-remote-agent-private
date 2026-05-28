import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  getChannelAgent: vi.fn(),
  getChannelAgentOverrideType: vi.fn(),
  getChannelAgentType: vi.fn(),
  getProject: vi.fn(),
  getSession: vi.fn(),
  getWorkspaceProfileForChannel: vi.fn(),
}));

const registryMocks = vi.hoisted(() => ({
  assessProjectRegistration: vi.fn(),
}));

vi.mock("../../db/database.js", () => ({
  ...dbMocks,
}));

vi.mock("../../desktop/registry.js", () => ({
  ...registryMocks,
}));

import { execute } from "./agent.js";

describe("/agent status", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getChannelAgentOverrideType.mockReturnValue(null);
    dbMocks.getChannelAgentType.mockReturnValue(null);
    dbMocks.getWorkspaceProfileForChannel.mockReturnValue({
      workspace_key: "c:\\projects\\demo",
      project_path: "C:\\Projects\\demo",
      label: "demo",
      default_agent_type: null,
      allowed_agent_types: [],
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: null,
      channelOverrideAgentType: null,
      effectiveAgentType: null,
      availableAgentTypes: [],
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
      runtimeContractSummary:
        "Best for right now: repo tours, code edits, tests/builds, and ordinary commands. No repo-side runtime contract is required.",
      discordTargetSummary:
        "Discord will use the standard Codex workspace flow for reading files, editing code, and running ordinary commands.",
      starterPrompt: "analyze this project and tell me the main entrypoints",
      starterPromptReason: "This is a safe first message for a normal repo with no custom runtime.",
    });
  });

  it("describes the no-agent state as generic mode instead of a required setup failure", async () => {
    dbMocks.getChannelAgent.mockReturnValue(null);
    dbMocks.getProject.mockReturnValue({
      channel_id: "channel-1",
      project_path: "C:\\Projects\\demo",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    dbMocks.getSession.mockReturnValue(null);

    const interaction = {
      channelId: "channel-1",
      guildId: "guild-1",
      options: {
        getSubcommand: vi.fn(() => "status"),
      },
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    expect(embed.data.description).toContain("Effective mode: **Generic mode**");
    expect(embed.data.description).toContain("Generic mode is the safest default for ordinary repos");
    expect(embed.data.description).toContain("Mode fit: **Aligned: generic mode fits this workspace**");
    expect(embed.data.description).toContain("Generic mode is the right default for this workspace today.");
    expect(embed.data.description).toContain("You can keep using this workspace without any extra mode");
    expect(embed.data.description).toContain("Project readiness: **Generic project: usable with zero custom integration**");
    expect(embed.data.description).toContain("Workspace signals: Signals detected: no specialized runtime files detected");
    expect(embed.data.description).toContain("Best for right now: repo tours, code edits, tests/builds, and ordinary commands. No repo-side runtime contract is required.");
    expect(embed.data.description).toContain("Discord target: Discord will use the standard Codex workspace flow for reading files, editing code, and running ordinary commands.");
    expect(embed.data.description).toContain("First Discord message to try: `analyze this project and tell me the main entrypoints`");
  });

  it("shows workspace mismatch guidance when a selected agent does not fit the project", async () => {
    dbMocks.getChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "github-ai-review",
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
    dbMocks.getChannelAgentOverrideType.mockReturnValue("github-ai-review");
    dbMocks.getChannelAgentType.mockReturnValue("github-ai-review");
    dbMocks.getWorkspaceProfileForChannel.mockReturnValue({
      workspace_key: "c:\\projects\\demo",
      project_path: "C:\\Projects\\demo",
      label: "demo",
      default_agent_type: "github-ai-review",
      allowed_agent_types: ["github-ai-review", "kiwoom"],
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
    dbMocks.getProject.mockReturnValue({
      channel_id: "channel-1",
      project_path: "C:\\Projects\\demo",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    dbMocks.getSession.mockReturnValue(null);
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: "github-ai-review",
      channelOverrideAgentType: "github-ai-review",
      effectiveAgentType: "github-ai-review",
      availableAgentTypes: ["github-ai-review", "kiwoom"],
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
      runtimeContractSummary:
        "Best for right now: runtime status checks, safe wrapper commands, logs, and result folders through the project-native workflow.",
      discordTargetSummary:
        "Discord will target the selected `github-ai-review` runtime. Primary entrypoint hint: node dist/index.js daily --limit 5 --repeat-days 30 --json",
      starterPrompt: "check the runtime status and summarize what this workspace controls",
      starterPromptReason: "This matches a project-native runtime, so start with a status-oriented prompt.",
    });

    const interaction = {
      channelId: "channel-1",
      guildId: "guild-1",
      options: {
        getSubcommand: vi.fn(() => "status"),
      },
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    expect(embed.data.description).toContain("Effective mode: **github-ai-review mode selected**");
    expect(embed.data.description).toContain("Workspace signals: Signals detected: Kiwom Auto Trader hints:");
    expect(embed.data.description).toContain("Mode fit: **Mismatch: stronger kiwoom workspace fit detected**");
    expect(embed.data.description).toContain("The channel mode and the strongest workspace signals disagree.");
    expect(embed.data.description).toContain("Best for right now: runtime status checks, safe wrapper commands, logs, and result folders through the project-native workflow.");
    expect(embed.data.description).toContain("Discord target: Discord will target the selected `github-ai-review` runtime.");
    expect(embed.data.description).toContain("Workspace warning:");
    expect(embed.data.description).toContain("Why this fix helps: Replace the selected agent.");
    expect(embed.data.description).toContain("Next action: Switch this channel to `kiwoom` mode so Discord follows the workspace's detected runtime.");
    expect(embed.data.description).toContain("Desktop suggestion: if this channel really needs a specialized runtime, switch it to `kiwoom` from the tray UI.");
    expect(embed.data.description).toContain("First Discord message to try: `check the runtime status and summarize what this workspace controls`");
  });
});
