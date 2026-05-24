import { beforeEach, describe, expect, it, vi } from "vitest";

const {
  initDatabase,
  clearChannelAgent,
  clearSession,
  deleteCustomAgent,
  getChannelAgent,
  getCustomAgent,
  getProjectsByAgentType,
  listCustomAgents,
  getProject,
  registerProject,
  upsertCustomAgent,
  upsertChannelAgent,
} = vi.hoisted(() => ({
  initDatabase: vi.fn(),
  clearChannelAgent: vi.fn(),
  clearSession: vi.fn(),
  deleteCustomAgent: vi.fn(() => true),
  getChannelAgent: vi.fn(() => null),
  getCustomAgent: vi.fn(() => undefined),
  getProjectsByAgentType: vi.fn(() => []),
  listCustomAgents: vi.fn(() => []),
  getProject: vi.fn(() => null),
  registerProject: vi.fn(),
  upsertCustomAgent: vi.fn(),
  upsertChannelAgent: vi.fn(),
}));

vi.mock("../db/database.js", () => ({
  clearChannelAgent,
  clearSession,
  deleteCustomAgent,
  getAllProjects: vi.fn(() => []),
  getChannelAgent,
  getCustomAgent,
  getProject,
  getProjectsByAgentType,
  getSession: vi.fn(() => null),
  initDatabase,
  listCustomAgents,
  registerProject,
  setAutoApprove: vi.fn(),
  unregisterProject: vi.fn(),
  upsertCustomAgent,
  upsertChannelAgent,
}));

import { runRegistryCli } from "./registry-cli.js";

describe("registry CLI", () => {
  beforeEach(() => {
    initDatabase.mockReset();
    clearChannelAgent.mockReset();
    clearSession.mockReset();
    deleteCustomAgent.mockReset();
    deleteCustomAgent.mockReturnValue(true);
    getChannelAgent.mockReset();
    getChannelAgent.mockReturnValue(null);
    getCustomAgent.mockReset();
    getCustomAgent.mockReturnValue(undefined);
    getProjectsByAgentType.mockReset();
    getProjectsByAgentType.mockReturnValue([]);
    listCustomAgents.mockReset();
    listCustomAgents.mockReturnValue([]);
    getProject.mockReset();
    getProject.mockReturnValue(null);
    registerProject.mockReset();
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
    getChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "used-market-full",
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
    expect(upsertChannelAgent).toHaveBeenCalledWith("channel-1", "guild-1", "kiwoom");
    expect(clearSession).toHaveBeenCalledWith("channel-1");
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
    getChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "kiwoom",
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
    getChannelAgent.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      agent_type: "kiwoom",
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
    ]);

    expect(result).toMatchObject({ ok: true });
    expect(upsertCustomAgent).toHaveBeenCalledWith(
      "brand-audit",
      "Brand Audit",
      "Review naming, UX copy, and visible product trust cues.",
    );
  });

  it("deletes a custom agent through the registry CLI and clears attached channel state", () => {
    initDatabase.mockImplementation(() => {});
    getCustomAgent.mockReturnValue({
      type: "brand-audit",
      label: "Brand Audit",
      description: "Review naming, UX copy, and visible product trust cues.",
      created_at: "2026-05-23 00:00:00",
      updated_at: "2026-05-23 00:00:00",
    });
    getProjectsByAgentType.mockReturnValue([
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

    const result = runRegistryCli([
      "delete-custom-agent",
      "--type",
      "brand-audit",
    ]);

    expect(result).toMatchObject({ ok: true, clearedChannels: 2 });
    expect(clearChannelAgent).toHaveBeenCalledWith("channel-1");
    expect(clearChannelAgent).toHaveBeenCalledWith("channel-2");
    expect(clearSession).toHaveBeenCalledWith("channel-1");
    expect(clearSession).toHaveBeenCalledWith("channel-2");
    expect(deleteCustomAgent).toHaveBeenCalledWith("brand-audit");
  });

  it("clears attached channel state for any supported agent type", () => {
    initDatabase.mockImplementation(() => {});
    getProjectsByAgentType.mockReturnValue([
      {
        channel_id: "channel-1",
        guild_id: "guild-1",
        project_path: "C:\\Projects\\trade",
        auto_approve: 0,
        created_at: "2026-05-23 00:00:00",
      },
    ]);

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
