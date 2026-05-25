import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  clearAgentPromptOverride,
  initDatabase,
  clearChannelAgent,
  clearSession,
  deleteCustomAgent,
  getAllProjects,
  getAgentPromptOverride,
  getChannelAgent,
  getChannelAgentOverrideType,
  getEffectiveChannelAgentType,
  getWorkspaceProfileForChannel,
  getCustomAgent,
  getProjectsByAgentType,
  listCustomAgents,
  getProject,
  registerProject,
  removeAgentTypeFromWorkspaceProfiles,
  getWorkspaceProfile,
  upsertWorkspaceProfile,
  upsertAgentPromptOverride,
  upsertCustomAgent,
  upsertChannelAgent,
} = vi.hoisted(() => ({
  clearAgentPromptOverride: vi.fn(),
  initDatabase: vi.fn(),
  clearChannelAgent: vi.fn(),
  clearSession: vi.fn(),
  deleteCustomAgent: vi.fn(() => true),
  getAllProjects: vi.fn(() => []),
  getAgentPromptOverride: vi.fn(() => undefined),
  getChannelAgent: vi.fn(() => null),
  getChannelAgentOverrideType: vi.fn(() => null),
  getEffectiveChannelAgentType: vi.fn(() => null),
  getWorkspaceProfileForChannel: vi.fn(() => undefined),
  getWorkspaceProfile: vi.fn(() => undefined),
  getCustomAgent: vi.fn(() => undefined),
  getProjectsByAgentType: vi.fn(() => []),
  listCustomAgents: vi.fn(() => []),
  getProject: vi.fn(() => null),
  removeAgentTypeFromWorkspaceProfiles: vi.fn(),
  registerProject: vi.fn(),
  upsertWorkspaceProfile: vi.fn(),
  upsertAgentPromptOverride: vi.fn(),
  upsertCustomAgent: vi.fn(),
  upsertChannelAgent: vi.fn(),
}));

vi.mock("../db/database.js", () => ({
  clearAgentPromptOverride,
  clearChannelAgent,
  clearSession,
  deleteCustomAgent,
  getAllProjects,
  getAgentPromptOverride,
  getChannelAgent,
  getChannelAgentOverrideType,
  getEffectiveChannelAgentType,
  getWorkspaceProfileForChannel,
  getWorkspaceProfile,
  getCustomAgent,
  getProject,
  getProjectsByAgentType,
  getSession: vi.fn(() => null),
  initDatabase,
  listCustomAgents,
  removeAgentTypeFromWorkspaceProfiles,
  registerProject,
  setAutoApprove: vi.fn(),
  unregisterProject: vi.fn(),
  upsertAgentPromptOverride,
  upsertWorkspaceProfile,
  upsertCustomAgent,
  upsertChannelAgent,
}));

import { runRegistryCli } from "./registry-cli.js";

describe("registry CLI", () => {
  beforeEach(() => {
    clearAgentPromptOverride.mockReset();
    initDatabase.mockReset();
    clearChannelAgent.mockReset();
    clearSession.mockReset();
    deleteCustomAgent.mockReset();
    deleteCustomAgent.mockReturnValue(true);
    getAllProjects.mockReset();
    getAllProjects.mockReturnValue([]);
    getAgentPromptOverride.mockReset();
    getAgentPromptOverride.mockReturnValue(undefined);
    getChannelAgent.mockReset();
    getChannelAgent.mockReturnValue(null);
    getChannelAgentOverrideType.mockReset();
    getChannelAgentOverrideType.mockReturnValue(null);
    getEffectiveChannelAgentType.mockReset();
    getEffectiveChannelAgentType.mockReturnValue(null);
    getWorkspaceProfileForChannel.mockReset();
    getWorkspaceProfileForChannel.mockReturnValue(undefined);
    getWorkspaceProfile.mockReset();
    getWorkspaceProfile.mockReturnValue(undefined);
    getCustomAgent.mockReset();
    getCustomAgent.mockReturnValue(undefined);
    getProjectsByAgentType.mockReset();
    getProjectsByAgentType.mockReturnValue([]);
    listCustomAgents.mockReset();
    listCustomAgents.mockReturnValue([]);
    getProject.mockReset();
    getProject.mockReturnValue(null);
    removeAgentTypeFromWorkspaceProfiles.mockReset();
    registerProject.mockReset();
    upsertAgentPromptOverride.mockReset();
    upsertWorkspaceProfile.mockReset();
    upsertCustomAgent.mockReset();
    upsertChannelAgent.mockReset();
  });

  it("opens the controller database in read-only mode for snapshot requests", () => {
    initDatabase.mockImplementation(() => {});

    const result = runRegistryCli(["snapshot"]);

    expect(result).toMatchObject({
      ok: true,
      snapshot: expect.any(Object),
    });
    expect(initDatabase).toHaveBeenCalledWith({ readonly: true, fileMustExist: true });
  });

  it("returns actionable guidance when the controller database is readonly", () => {
    const error = Object.assign(new Error("attempt to write a readonly database"), {
      code: "SQLITE_READONLY",
    });
    initDatabase.mockImplementation(() => {
      throw error;
    });

    const result = runRegistryCli(["snapshot"]);

    expect(result).toMatchObject({
      ok: false,
      code: "SQLITE_READONLY",
      error: "Workspace registry is unavailable because the controller database is read-only.",
    });
    expect(result.detail).toContain("attempt to write a readonly database");
    expect(result.suggestion).toContain("write access to data.db");
  });

  it("clears the stored session after setting a channel agent from the registry CLI", () => {
    initDatabase.mockImplementation(() => {});
    getProject.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:\\project",
      auto_approve: 0,
      created_at: "2026-05-21 00:00:00",
    });

    const result = runRegistryCli([
      "set-agent",
      "--channel-id",
      "channel-1",
      "--agent-type",
      "kiwoom",
    ]);

    expect(result).toMatchObject({ ok: true });
    expect(upsertChannelAgent).toHaveBeenCalledWith("channel-1", expect.any(String), "kiwoom");
    expect(clearSession).toHaveBeenCalledWith("channel-1");
  });

  it("accepts newly supported dashboard agent modes", () => {
    initDatabase.mockImplementation(() => {});
    getProject.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:\\DeVelop\\discord_agent",
      auto_approve: 0,
      created_at: "2026-05-21 00:00:00",
    });

    const result = runRegistryCli([
      "set-agent",
      "--channel-id",
      "channel-1",
      "--agent-type",
      "discord-controller",
    ]);

    expect(result).toMatchObject({ ok: true });
    expect(upsertChannelAgent).toHaveBeenCalledWith("channel-1", expect.any(String), "discord-controller");
    expect(clearSession).toHaveBeenCalledWith("channel-1");
  });

  it("clears the stored session after clearing a channel agent from the registry CLI", () => {
    initDatabase.mockImplementation(() => {});

    const result = runRegistryCli([
      "clear-agent",
      "--channel-id",
      "channel-1",
    ]);

    expect(result).toMatchObject({ ok: true });
    expect(clearSession).toHaveBeenCalledWith("channel-1");
  });

  it("connects a dashboard workspace by saving the folder, selected agent, and clearing stale session state", () => {
    initDatabase.mockImplementation(() => {});
    getProject.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:\\Projects\\old",
      auto_approve: 0,
      created_at: "2026-05-21 00:00:00",
    });
    getChannelAgentOverrideType.mockReturnValue("used-market-full");
    getWorkspaceProfile.mockReturnValue({
      workspace_key: "c:\\projects\\old",
      project_path: "C:\\Projects\\old",
      label: "old",
      default_agent_type: "used-market-full",
      allowed_agent_types: ["used-market-full"],
      created_at: "2026-05-21 00:00:00",
      updated_at: "2026-05-21 00:00:00",
    });

    const result = runRegistryCli([
      "connect-workspace",
      "--channel-id",
      "channel-1",
      "--guild-id",
      "guild-1",
      "--project-path",
      "C:\\Projects\\new",
      "--agent-type",
      "kiwoom",
    ]);

    expect(result).toMatchObject({
      ok: true,
      sessionReset: true,
      projectChanged: true,
      agentChanged: true,
    });
    expect(registerProject).toHaveBeenCalledWith("channel-1", "C:\\Projects\\new", "guild-1");
    expect(upsertWorkspaceProfile).toHaveBeenCalledWith("C:\\Projects\\new", {
      defaultAgentType: "kiwoom",
      allowedAgentTypes: undefined,
    });
    expect(clearChannelAgent).toHaveBeenCalledWith("channel-1");
    expect(clearSession).toHaveBeenCalledWith("channel-1");
  });

  it("stores explicit workspace allowed agents when the dashboard saves them", () => {
    initDatabase.mockImplementation(() => {});

    const result = runRegistryCli([
      "connect-workspace",
      "--channel-id",
      "channel-1",
      "--guild-id",
      "guild-1",
      "--project-path",
      "C:\\Projects\\git",
      "--agent-type",
      "github-ai-review",
      "--allowed-agents",
      "github-ai-review,git-issue-research",
    ]);

    expect(result).toMatchObject({ ok: true });
    expect(upsertWorkspaceProfile).toHaveBeenCalledWith("C:\\Projects\\git", {
      defaultAgentType: "github-ai-review",
      allowedAgentTypes: ["github-ai-review", "git-issue-research"],
    });
  });

  it("keeps the stored session when the dashboard saves an unchanged workspace binding", () => {
    initDatabase.mockImplementation(() => {});
    getProject.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:\\Projects\\same",
      auto_approve: 0,
      created_at: "2026-05-21 00:00:00",
    });
    getChannelAgentOverrideType.mockReturnValue(null);
    getWorkspaceProfile.mockReturnValue({
      workspace_key: "c:\\projects\\same",
      project_path: "C:\\Projects\\same",
      label: "same",
      default_agent_type: "kiwoom",
      allowed_agent_types: ["kiwoom"],
      created_at: "2026-05-21 00:00:00",
      updated_at: "2026-05-21 00:00:00",
    });

    const result = runRegistryCli([
      "connect-workspace",
      "--channel-id",
      "channel-1",
      "--guild-id",
      "guild-1",
      "--project-path",
      "C:\\Projects\\same",
      "--agent-type",
      "kiwoom",
    ]);

    expect(result).toMatchObject({
      ok: true,
      sessionReset: false,
      projectChanged: false,
      agentChanged: false,
    });
    expect(registerProject).toHaveBeenCalledWith("channel-1", "C:\\Projects\\same", "guild-1");
    expect(clearSession).not.toHaveBeenCalled();
  });

  it("returns a dashboard workspace to generic mode and resets the next turn when the agent changes", () => {
    initDatabase.mockImplementation(() => {});
    getProject.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:\\Projects\\same",
      auto_approve: 0,
      created_at: "2026-05-21 00:00:00",
    });
    getChannelAgentOverrideType.mockReturnValue("kiwoom");
    getWorkspaceProfile.mockReturnValue({
      workspace_key: "c:\\projects\\same",
      project_path: "C:\\Projects\\same",
      label: "same",
      default_agent_type: "kiwoom",
      allowed_agent_types: ["kiwoom"],
      created_at: "2026-05-21 00:00:00",
      updated_at: "2026-05-21 00:00:00",
    });

    const result = runRegistryCli([
      "connect-workspace",
      "--channel-id",
      "channel-1",
      "--guild-id",
      "guild-1",
      "--project-path",
      "C:\\Projects\\same",
      "--agent-type",
      "generic",
    ]);

    expect(result).toMatchObject({
      ok: true,
      sessionReset: true,
      projectChanged: false,
      agentChanged: true,
    });
    expect(clearChannelAgent).toHaveBeenCalledWith("channel-1");
    expect(clearSession).toHaveBeenCalledWith("channel-1");
  });

  it("can force a fresh next turn even when the dashboard binding is unchanged", () => {
    initDatabase.mockImplementation(() => {});
    getProject.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:\\Projects\\same",
      auto_approve: 0,
      created_at: "2026-05-21 00:00:00",
    });
    getChannelAgent.mockReturnValue(null);

    const result = runRegistryCli([
      "connect-workspace",
      "--channel-id",
      "channel-1",
      "--guild-id",
      "guild-1",
      "--project-path",
      "C:\\Projects\\same",
      "--agent-type",
      "generic",
      "--fresh-session",
      "true",
    ]);

    expect(result).toMatchObject({
      ok: true,
      sessionReset: true,
      projectChanged: false,
      agentChanged: false,
    });
    expect(clearSession).toHaveBeenCalledWith("channel-1");
  });

  it("saves a custom agent through the registry CLI", () => {
    initDatabase.mockImplementation(() => {});

    const result = runRegistryCli([
      "upsert-custom-agent",
      "--type",
      "brand-audit",
      "--label",
      "Brand Audit",
      "--description",
      "Review naming, UX copy, and visible product trust cues.",
      "--prompt",
      "Act like a brand strategist and keep the answer crisp.",
    ]);

    expect(result).toMatchObject({ ok: true });
    expect(upsertCustomAgent).toHaveBeenCalledWith(
      "brand-audit",
      "Brand Audit",
      "Review naming, UX copy, and visible product trust cues.",
      "Act like a brand strategist and keep the answer crisp.",
    );
  });

  it("deletes a custom agent through the registry CLI and clears attached channel state", () => {
    initDatabase.mockImplementation(() => {});
    getCustomAgent.mockReturnValue({
      type: "brand-audit",
      label: "Brand Audit",
      description: "Review naming, UX copy, and visible product trust cues.",
      prompt_text: "Act like a brand strategist and keep the answer crisp.",
      created_at: "2026-05-23 00:00:00",
      updated_at: "2026-05-23 00:00:00",
    });
    getAllProjects.mockReturnValue([
      {
        channel_id: "channel-1",
        guild_id: "guild-1",
        project_path: "C:\\Projects\\brand",
        auto_approve: 0,
        created_at: "2026-05-23 00:00:00",
      },
      {
        channel_id: "channel-2",
        guild_id: "guild-1",
        project_path: "C:\\Projects\\ops",
        auto_approve: 0,
        created_at: "2026-05-23 00:00:00",
      },
    ]);
    getEffectiveChannelAgentType
      .mockReturnValueOnce("brand-audit")
      .mockReturnValueOnce("brand-audit");
    getChannelAgentOverrideType
      .mockReturnValueOnce("brand-audit")
      .mockReturnValueOnce(null);

    const result = runRegistryCli([
      "delete-custom-agent",
      "--type",
      "brand-audit",
    ]);

    expect(result).toMatchObject({ ok: true, clearedChannels: 2 });
    expect(clearChannelAgent).toHaveBeenCalledWith("channel-1");
    expect(clearSession).toHaveBeenCalledWith("channel-1");
    expect(clearSession).toHaveBeenCalledWith("channel-2");
    expect(removeAgentTypeFromWorkspaceProfiles).toHaveBeenCalledWith("brand-audit");
    expect(clearAgentPromptOverride).toHaveBeenCalledWith("brand-audit");
    expect(deleteCustomAgent).toHaveBeenCalledWith("brand-audit");
  });

  it("stores built-in mode prompt overrides through the registry CLI", () => {
    initDatabase.mockImplementation(() => {});

    const result = runRegistryCli([
      "upsert-mode-prompt",
      "--type",
      "frontend-ui",
      "--prompt",
      "Always summarize duplicate buttons and the main tested user flow.",
    ]);

    expect(result).toMatchObject({ ok: true, agentChanged: true });
    expect(upsertAgentPromptOverride).toHaveBeenCalledWith(
      "frontend-ui",
      "Always summarize duplicate buttons and the main tested user flow.",
    );
  });

  it("clears attached channel state for any supported agent type", () => {
    initDatabase.mockImplementation(() => {});
    getAllProjects.mockReturnValue([
      {
        channel_id: "channel-1",
        guild_id: "guild-1",
        project_path: "C:\\Projects\\trade",
        auto_approve: 0,
        created_at: "2026-05-23 00:00:00",
      },
    ]);
    getEffectiveChannelAgentType.mockReturnValueOnce("frontend-ui");
    getChannelAgentOverrideType.mockReturnValueOnce("frontend-ui");

    const result = runRegistryCli([
      "clear-agent-type",
      "--agent-type",
      "frontend-ui",
    ]);

    expect(result).toMatchObject({ ok: true, clearedChannels: 1 });
    expect(clearChannelAgent).toHaveBeenCalledWith("channel-1");
    expect(clearSession).toHaveBeenCalledWith("channel-1");
    expect(deleteCustomAgent).not.toHaveBeenCalled();
  });
});
