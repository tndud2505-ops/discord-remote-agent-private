import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  clearSession: vi.fn(),
  getProject: vi.fn(),
}));

const sessionManagerMocks = vi.hoisted(() => ({
  isActive: vi.fn(() => false),
}));

vi.mock("../../db/database.js", () => ({
  ...dbMocks,
}));

vi.mock("../../codex/session-manager.js", () => ({
  sessionManager: sessionManagerMocks,
}));

import { execute } from "./reset-session.js";

describe("/reset-session", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getProject.mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:\\Projects\\demo",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
  });

  it("clears only the stored Codex session for the next Discord message", async () => {
    const interaction = {
      channelId: "channel-1",
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    expect(dbMocks.clearSession).toHaveBeenCalledWith("channel-1");
    expect(interaction.editReply).toHaveBeenCalledWith({
      content: expect.stringContaining("Next Discord message"),
    });
  });
});
