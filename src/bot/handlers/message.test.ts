import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("../../db/database.js", () => ({
  getChannelAgentType: vi.fn(),
  getAgentPromptOverride: vi.fn(() => undefined),
  getProject: vi.fn(),
}));

vi.mock("../../security/guard.js", () => ({
  isAllowedUser: vi.fn(() => true),
  checkRateLimit: vi.fn(() => true),
}));

vi.mock("../../codex/session-manager.js", () => ({
  sessionManager: {
    hasPendingCustomInput: vi.fn(() => false),
    resolveCustomInput: vi.fn(() => true),
    isActive: vi.fn(() => false),
    hasQueue: vi.fn(() => false),
    isQueueFull: vi.fn(() => false),
    setPendingQueue: vi.fn(),
    sendMessage: vi.fn(),
  },
}));

import { getChannelAgentType, getProject } from "../../db/database.js";
import { sessionManager } from "../../codex/session-manager.js";
import { handleMessage } from "./message.js";

function createMessage(content: string) {
  return {
    author: { id: "user-1", bot: false },
    guild: { id: "guild-1" },
    guildId: "guild-1",
    channelId: "channel-1",
    content,
    attachments: new Map(),
    channel: {
      id: "channel-1",
      send: vi.fn(),
      isSendable: () => true,
    },
    reply: vi.fn(),
    react: vi.fn(),
  } as any;
}

describe("handleMessage used-market-full routing", () => {
  beforeEach(() => {
    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:/DeVelop/generic-no-contract-workspace",
      auto_approve: 0,
      created_at: new Date().toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue(null as any);
    vi.mocked(sessionManager.sendMessage).mockReset();
  });

  it("routes used-market messages through the normal Codex session path when no contract exists", async () => {
    const message = createMessage("Set a RAM price alert below 40000 won");

    await handleMessage(message);

    expect(sessionManager.sendMessage).toHaveBeenCalledTimes(1);
    expect(sessionManager.sendMessage).toHaveBeenCalledWith(message.channel, message.content);
  });
});

describe("handleMessage github-ai-review routing", () => {
  beforeEach(() => {
    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:/DeVelop/searching_github_issue",
      auto_approve: 0,
      created_at: new Date().toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue("github-ai-review");
    vi.mocked(sessionManager.sendMessage).mockReset();
  });

  it("sends review requests through the normal Codex session path", async () => {
    const message = createMessage("Show me today's hot AI agent repos");

    await handleMessage(message);

    expect(sessionManager.sendMessage).toHaveBeenCalledTimes(1);
    expect(sessionManager.sendMessage).toHaveBeenCalledWith(message.channel, message.content);
  });

  it("also routes non-review github agent messages through the same Codex session path", async () => {
    const message = createMessage("Adjust the ranking guidance for this mode");

    await handleMessage(message);

    expect(sessionManager.sendMessage).toHaveBeenCalledTimes(1);
    expect(sessionManager.sendMessage).toHaveBeenCalledWith(message.channel, message.content);
  });

  it("keeps github-ai-review on the Codex session path even when the workspace exposes a runtime contract", async () => {
    const projectPath = fs.mkdtempSync(path.join(os.tmpdir(), "github-contract-session-"));
    const contractPath = path.join(projectPath, ".codex-discord", "discord-transport.json");
    fs.mkdirSync(path.dirname(contractPath), { recursive: true });
    fs.writeFileSync(contractPath, JSON.stringify({ version: 1 }, null, 2));

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: projectPath,
      auto_approve: 0,
      created_at: new Date().toISOString(),
    });

    const message = createMessage("한국어로 하나하나 설명해줘");

    await handleMessage(message);

    expect(sessionManager.sendMessage).toHaveBeenCalledTimes(1);
    expect(sessionManager.sendMessage).toHaveBeenCalledWith(message.channel, message.content);

    const inboxPendingDir = path.join(projectPath, ".codex-discord", "inbox", "pending");
    expect(fs.existsSync(inboxPendingDir)).toBe(false);

    fs.rmSync(projectPath, { recursive: true, force: true });
  });
});

describe("handleMessage generic project runtime contract", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("keeps generic channels on the Codex session path even when a transport contract exists", async () => {
    const projectPath = fs.mkdtempSync(path.join(os.tmpdir(), "message-contract-"));
    tempDirs.push(projectPath);
    const contractPath = path.join(projectPath, ".codex-discord", "discord-transport.json");
    fs.mkdirSync(path.dirname(contractPath), { recursive: true });
    fs.writeFileSync(contractPath, JSON.stringify({ version: 1 }, null, 2));

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: projectPath,
      auto_approve: 0,
      created_at: new Date().toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue(null as any);
    vi.mocked(sessionManager.sendMessage).mockReset();

    const message = createMessage("Watch this laptop under 600000 won");

    await handleMessage(message);

    expect(sessionManager.sendMessage).toHaveBeenCalledTimes(1);
    expect(sessionManager.sendMessage).toHaveBeenCalledWith(message.channel, message.content);

    const inboxPendingDir = path.join(projectPath, ".codex-discord", "inbox", "pending");
    expect(fs.existsSync(inboxPendingDir)).toBe(false);
  });

  it("routes into the project runtime only when the channel explicitly uses a non-generic mode", async () => {
    const projectPath = fs.mkdtempSync(path.join(os.tmpdir(), "message-contract-explicit-"));
    tempDirs.push(projectPath);
    const contractPath = path.join(projectPath, ".codex-discord", "discord-transport.json");
    fs.mkdirSync(path.dirname(contractPath), { recursive: true });
    fs.writeFileSync(contractPath, JSON.stringify({ version: 1 }, null, 2));

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: projectPath,
      auto_approve: 0,
      created_at: new Date().toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue("stock-trading" as any);
    vi.mocked(sessionManager.sendMessage).mockReset();

    const message = createMessage("Watch this laptop under 600000 won");

    await handleMessage(message);

    expect(sessionManager.sendMessage).not.toHaveBeenCalled();

    const inboxPendingDir = path.join(projectPath, ".codex-discord", "inbox", "pending");
    const files = fs.readdirSync(inboxPendingDir);
    expect(files).toHaveLength(1);
  });

  it("runs a structured project command from a normal Discord message when the project defines commands.json", async () => {
    const projectPath = fs.mkdtempSync(path.join(os.tmpdir(), "message-command-manifest-"));
    tempDirs.push(projectPath);
    const contractPath = path.join(projectPath, ".codex-discord", "discord-transport.json");
    const commandsPath = path.join(projectPath, ".codex-discord", "commands.json");
    fs.mkdirSync(path.dirname(contractPath), { recursive: true });
    fs.writeFileSync(contractPath, JSON.stringify({ version: 1 }, null, 2));
    fs.writeFileSync(
      commandsPath,
      JSON.stringify({
        version: 1,
        commands: [
          {
            id: "watch.add",
            label: "Add Watch",
            description: "Add a market watch rule",
            fields: [
              {
                name: "category",
                type: "choice",
                required: true,
                options: ["gpu", "cpu"],
              },
              {
                name: "price",
                type: "number",
                required: true,
              },
            ],
          },
        ],
      }, null, 2),
    );

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: projectPath,
      auto_approve: 0,
      created_at: new Date().toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue(null as any);
    vi.mocked(sessionManager.sendMessage).mockReset();

    const message = createMessage("!watch.add category=gpu, price=500000");

    await handleMessage(message);

    expect(sessionManager.sendMessage).not.toHaveBeenCalled();
    expect(message.react).toHaveBeenCalledWith("✅");

    const inboxPendingDir = path.join(projectPath, ".codex-discord", "inbox", "pending");
    const files = fs.readdirSync(inboxPendingDir);
    expect(files).toHaveLength(1);

    const payload = JSON.parse(fs.readFileSync(path.join(inboxPendingDir, files[0]), "utf8"));
    expect(payload.kind).toBe("command");
    expect(payload.commandId).toBe("watch.add");
    expect(payload.args).toEqual({
      category: "gpu",
      price: 500000,
    });
  });

  it("returns a validation error when a structured project command message has invalid args", async () => {
    const projectPath = fs.mkdtempSync(path.join(os.tmpdir(), "message-command-error-"));
    tempDirs.push(projectPath);
    const contractPath = path.join(projectPath, ".codex-discord", "discord-transport.json");
    const commandsPath = path.join(projectPath, ".codex-discord", "commands.json");
    fs.mkdirSync(path.dirname(contractPath), { recursive: true });
    fs.writeFileSync(contractPath, JSON.stringify({ version: 1 }, null, 2));
    fs.writeFileSync(
      commandsPath,
      JSON.stringify({
        version: 1,
        commands: [
          {
            id: "watch.add",
            label: "Add Watch",
            description: "Add a market watch rule",
            fields: [
              {
                name: "price",
                type: "number",
                required: true,
              },
            ],
          },
        ],
      }, null, 2),
    );

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: projectPath,
      auto_approve: 0,
      created_at: new Date().toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue(null as any);
    vi.mocked(sessionManager.sendMessage).mockReset();

    const message = createMessage("!watch.add price=cheap");

    await handleMessage(message);

    expect(sessionManager.sendMessage).not.toHaveBeenCalled();
    expect(message.reply).toHaveBeenCalledWith(expect.stringContaining('Field "price" must be a number.'));
    const inboxPendingDir = path.join(projectPath, ".codex-discord", "inbox", "pending");
    expect(fs.existsSync(inboxPendingDir)).toBe(false);
  });
});
