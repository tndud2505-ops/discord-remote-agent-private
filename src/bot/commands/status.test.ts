import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  getAllProjects: vi.fn(),
  getChannelAgentOverrideType: vi.fn(),
  getChannelAgentType: vi.fn(),
  getSession: vi.fn(),
  getWorkspaceProfileForChannel: vi.fn(),
}));

const registryMocks = vi.hoisted(() => ({
  assessProjectRegistration: vi.fn(),
}));

vi.mock("../../db/database.js", () => dbMocks);
vi.mock("../../desktop/registry.js", () => registryMocks);

import { execute } from "./status.js";

describe("/status", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getChannelAgentOverrideType.mockReturnValue(null);
    dbMocks.getAllProjects.mockReturnValue([
      {
        channel_id: "channel-1",
        guild_id: "guild-1",
        project_path: "C:\\Projects\\demo",
        auto_approve: 0,
        created_at: new Date(0).toISOString(),
      },
    ]);
    dbMocks.getSession.mockReturnValue({
      id: "session-1",
      channel_id: "channel-1",
      session_id: null,
      status: "idle",
      last_activity: "2026-05-21T00:00:00.000Z",
      created_at: new Date(0).toISOString(),
    });
  });

  it("shows generic mode and readiness guidance when no specialized agent is selected", async () => {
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
        summary: "Discord will use the normal Codex workspace flow here.",
      },
      modeAlignment: {
        title: "Aligned: generic mode fits this workspace",
        summary: "No specialized runtime signals were detected. Generic mode is the right default for this workspace today.",
      },
      readiness: {
        level: "generic",
        title: "Generic project: usable with zero custom integration",
      },
      bestFit: {
        title: "Generic workspace fit",
        summary: "No specialized runtime signals were detected.",
      },
      health: "ok",
      warnings: [],
      bestMatch: null,
      runtimeContractSummary:
        "Best for right now: repo tours, code edits, tests/builds, and ordinary commands. No repo-side runtime contract is required.",
      discordTargetSummary:
        "Discord will use the standard Codex workspace flow for reading files, editing code, and running ordinary commands.",
      nextAction: "Keep Generic mode and start using the project immediately from Discord.",
    });

    const interaction = {
      guildId: "guild-1",
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    expect(embed.data.fields[0].value).toContain("Effective mode: **Generic**");
    expect(embed.data.fields[0].value).toContain("Mode fit: **Aligned: generic mode fits this workspace**");
    expect(embed.data.fields[0].value).toContain("No specialized runtime signals were detected. Generic mode is the right default for this workspace today.");
    expect(embed.data.fields[0].value).toContain("Project readiness: **Generic project: usable with zero custom integration**");
    expect(embed.data.fields[0].value).toContain("Best for right now: repo tours, code edits, tests/builds, and ordinary commands. No repo-side runtime contract is required.");
    expect(embed.data.fields[0].value).toContain("Discord target: Discord will use the standard Codex workspace flow for reading files, editing code, and running ordinary commands.");
    expect(embed.data.fields[0].value).toContain("Detected workspace fit: **Generic workspace fit**");
    expect(embed.data.fields[0].value).toContain("Next step: Keep Generic mode and start using the project immediately from Discord.");
  });

  it("surfaces workspace mismatch warnings before the operator opens the tray", async () => {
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
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: "github-ai-review",
      channelOverrideAgentType: "github-ai-review",
      effectiveAgentType: "github-ai-review",
      availableAgentTypes: ["github-ai-review", "kiwoom"],
      selectedAgentType: "github-ai-review",
      assignedMode: {
        title: "GitHub AI Review selected",
        summary: "Discord will target this workspace through the selected specialized runtime.",
      },
      modeAlignment: {
        title: "Mismatch: stronger kiwoom workspace fit detected",
        summary: "The channel mode and the strongest workspace signals disagree.",
      },
      readiness: {
        level: "native-control-plane",
        title: "Project-native control plane detected",
      },
      bestFit: {
        title: "Kiwom Auto Trader signals detected",
        summary: "The strongest workspace signals point to `kiwoom`.",
      },
      health: "warning",
      warnings: [
        "Selected agent `github-ai-review` does not match the strongest workspace signals. Suggested agent: `kiwoom`.",
      ],
      recommendedAction: {
        type: "set-agent",
        discordCommand: "/agent set type:kiwoom",
      },
      bestMatch: {
        type: "kiwoom",
      },
      runtimeContractSummary:
        "Best for right now: runtime status checks, safe wrapper commands, logs, and result folders through the project-native workflow.",
      discordTargetSummary:
        "Discord will target the selected `github-ai-review` runtime. Primary entrypoint hint: node dist/index.js daily --limit 5 --repeat-days 30 --json",
      nextAction: "Switch this channel to `kiwoom` mode so Discord follows the workspace's detected runtime.",
    });

    const interaction = {
      guildId: "guild-1",
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const embed = payload.embeds[0];
    expect(embed.data.fields[0].value).toContain("Effective mode: **GitHub AI Review** (`github-ai-review`)");
    expect(embed.data.fields[0].value).toContain("Mode fit: **Mismatch: stronger kiwoom workspace fit detected**");
    expect(embed.data.fields[0].value).toContain("The channel mode and the strongest workspace signals disagree.");
    expect(embed.data.fields[0].value).toContain("Best for right now: runtime status checks, safe wrapper commands, logs, and result folders through the project-native workflow.");
    expect(embed.data.fields[0].value).toContain("Discord target: Discord will target the selected `github-ai-review` runtime.");
    expect(embed.data.fields[0].value).toContain("Detected workspace fit: **Kiwom Auto Trader signals detected**");
    expect(embed.data.fields[0].value).toContain("Next step: Switch this channel to `kiwoom` mode");
    expect(embed.data.fields[0].value).toContain("Workspace warning: Selected agent `github-ai-review` does not match the strongest workspace signals. Suggested agent: `kiwoom`.");
    expect(embed.data.fields[0].value).toContain("Mode suggestion: switch this workspace to `kiwoom` from the desktop UI only if it truly needs a specialized runtime.");
  });

  it("keeps verbose registry status fields within Discord's embed field limit", async () => {
    dbMocks.getAllProjects.mockReturnValue([
      {
        channel_id: "channel-long",
        guild_id: "guild-1",
        project_path: `C:\\Projects\\${"deep-folder-".repeat(35)}demo`,
        auto_approve: 1,
        created_at: new Date(0).toISOString(),
      },
    ]);
    dbMocks.getChannelAgentType.mockReturnValue("github-ai-review");
    dbMocks.getWorkspaceProfileForChannel.mockReturnValue({
      workspace_key: "c:\\projects\\long",
      project_path: `C:\\Projects\\${"deep-folder-".repeat(35)}demo`,
      label: "demo",
      default_agent_type: "github-ai-review",
      allowed_agent_types: ["github-ai-review", "kiwoom"],
      created_at: new Date(0).toISOString(),
      updated_at: new Date(0).toISOString(),
    });
    dbMocks.getSession.mockReturnValue({
      id: "session-long",
      channel_id: "channel-long",
      session_id: "thread-long",
      status: "idle",
      last_activity: "2026-05-21T00:00:00.000Z",
      created_at: new Date(0).toISOString(),
    });
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: "github-ai-review",
      channelOverrideAgentType: "github-ai-review",
      effectiveAgentType: "github-ai-review",
      availableAgentTypes: ["github-ai-review", "kiwoom"],
      selectedAgentType: "github-ai-review",
      assignedMode: {
        title: "GitHub AI Review selected",
        summary: "Discord will target this workspace through the selected specialized runtime.",
      },
      modeAlignment: {
        title: "Mismatch: stronger kiwoom workspace fit detected",
        summary: "The channel mode and the strongest workspace signals disagree. ".repeat(8),
      },
      readiness: {
        level: "native-control-plane",
        title: "Project-native control plane detected",
      },
      bestFit: {
        title: "Kiwom Auto Trader signals detected",
        summary: "The strongest workspace signals point to `kiwoom`.",
      },
      health: "warning",
      warnings: [
        "Selected agent `github-ai-review` does not match the strongest workspace signals. Suggested agent: `kiwoom`.",
      ],
      recommendedAction: {
        type: "set-agent",
        discordCommand: "/agent set type:kiwoom",
      },
      bestMatch: {
        type: "kiwoom",
      },
      runtimeContractSummary:
        "Best for right now: runtime status checks, safe wrapper commands, logs, and result folders through the project-native workflow. ".repeat(8),
      discordTargetSummary:
        "Discord will target the selected `github-ai-review` runtime. Primary entrypoint hint: node dist/index.js daily --limit 5 --repeat-days 30 --json. ".repeat(6),
      nextAction: "Switch this channel to `kiwoom` mode so Discord follows the workspace's detected runtime.",
    });

    const interaction = {
      guildId: "guild-1",
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    const payload = interaction.editReply.mock.calls[0]?.[0];
    const fieldValue = payload.embeds[0].data.fields[0].value;
    expect(fieldValue.length).toBeLessThanOrEqual(1024);
    expect(fieldValue).toContain("Mode suggestion: switch this workspace to `kiwoom` from the desktop UI only if it truly needs a specialized runtime.");
  });
});
