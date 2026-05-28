import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMocks = vi.hoisted(() => ({
  getProject: vi.fn(),
}));

const manifestMocks = vi.hoisted(() => ({
  formatProjectCommandUsage: vi.fn(() => "runtime.status"),
  loadProjectCommandsManifest: vi.fn(),
  parseProjectCommandArgs: vi.fn(),
}));

const transportMocks = vi.hoisted(() => ({
  enqueueDiscordCommand: vi.fn(),
}));

vi.mock("../../db/database.js", () => ({
  ...dbMocks,
}));

vi.mock("../../project-contracts/commands-manifest.js", () => ({
  ...manifestMocks,
}));

vi.mock("../../project-contracts/discord-transport.js", () => ({
  ...transportMocks,
}));

import { execute } from "./command.js";

describe("/command", () => {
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

  it("lists the project commands defined in commands.json", async () => {
    manifestMocks.loadProjectCommandsManifest.mockReturnValue({
      version: 1,
      commands: [
        {
          id: "runtime.status",
          label: "Runtime Status",
          description: "Show the runtime status",
          fields: [],
        },
      ],
    });

    const interaction = {
      channelId: "channel-1",
      options: {
        getSubcommand: vi.fn(() => "list"),
      },
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    const payload = interaction.editReply.mock.calls[0]?.[0];
    expect(payload.embeds[0].data.description).toContain("runtime.status");
    expect(payload.embeds[0].data.description).toContain("Runtime Status");
  });

  it("validates args and enqueues a fixed command payload for the project runtime", async () => {
    manifestMocks.loadProjectCommandsManifest.mockReturnValue({
      version: 1,
      commands: [
        {
          id: "watch.add",
          label: "Add Watch",
          description: "Add a market watch rule",
          fields: [],
        },
      ],
    });
    manifestMocks.parseProjectCommandArgs.mockReturnValue({
      ok: true,
      args: {
        category: "gpu",
        price: 500000,
      },
    });
    transportMocks.enqueueDiscordCommand.mockResolvedValue(true);

    const interaction = {
      channelId: "channel-1",
      guildId: "guild-1",
      user: { id: "user-1" },
      options: {
        getSubcommand: vi.fn(() => "run"),
        getString: vi.fn((name: string) => {
          if (name === "name") return "watch.add";
          if (name === "args") return "category=gpu, price=500000";
          return null;
        }),
      },
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    expect(transportMocks.enqueueDiscordCommand).toHaveBeenCalledWith("C:\\Projects\\demo", {
      channelId: "channel-1",
      guildId: "guild-1",
      userId: "user-1",
      commandId: "watch.add",
      args: {
        category: "gpu",
        price: 500000,
      },
      attachments: [],
    });
    expect(interaction.editReply).toHaveBeenCalledWith({
      content: expect.stringContaining("watch.add"),
    });
  });
});
