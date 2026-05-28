import { describe, expect, it, vi } from "vitest";

vi.mock("../utils/config.js", () => ({
  getConfig: () => ({
    DISCORD_BOT_TOKEN: "token",
    DISCORD_GUILD_ID: "guild-1",
    DISCORD_GUILD_IDS: ["guild-1"],
    ALLOWED_USER_IDS: ["user-1"],
    BASE_PROJECT_DIR: "C:\\DeVelop",
    RATE_LIMIT_PER_MINUTE: 10,
    SHOW_COST: false,
  }),
}));

import { REGISTERED_COMMAND_NAMES } from "./client.js";

describe("Discord command registration", () => {
  it("keeps the public slash command surface minimal", () => {
    expect(REGISTERED_COMMAND_NAMES).toEqual([
      "register",
      "unregister",
      "status",
      "stop",
      "reset-session",
      "command",
      "help",
      "agent",
      "clear-chat",
      "purge",
    ]);
  });
});
