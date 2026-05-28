import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("../db/database.js", () => ({
  getAllProjects: vi.fn(() => []),
  getEffectiveChannelAgentType: vi.fn(() => null),
}));

import { getAllProjects, getEffectiveChannelAgentType } from "../db/database.js";
import {
  DiscordProjectTransport,
  enqueueDiscordCommand,
  enqueueDiscordUserMessage,
  resolveDiscordTransport,
} from "./discord-transport.js";

function createProjectRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "discord-transport-"));
}

function writeContract(projectPath: string, contract: Record<string, unknown> = {}): void {
  const contractPath = path.join(projectPath, ".codex-discord", "discord-transport.json");
  fs.mkdirSync(path.dirname(contractPath), { recursive: true });
  fs.writeFileSync(
    contractPath,
    JSON.stringify(
      {
        version: 1,
        ...contract,
      },
      null,
      2,
    ),
  );
}

function writeCommandsManifest(projectPath: string, manifest: Record<string, unknown>): void {
  const manifestPath = path.join(projectPath, ".codex-discord", "commands.json");
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
}

describe("resolveDiscordTransport", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("returns null when the project does not expose a Discord transport contract", () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);

    expect(resolveDiscordTransport(projectPath)).toBeNull();
  });

  it("resolves default inbox and outbox directories from the transport contract", () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);
    writeContract(projectPath);

    const transport = resolveDiscordTransport(projectPath);

    expect(transport).toBeTruthy();
    expect(transport?.inboxPendingDir).toBe(path.join(projectPath, ".codex-discord", "inbox", "pending"));
    expect(transport?.outboxPendingDir).toBe(path.join(projectPath, ".codex-discord", "outbox", "pending"));
  });
});

describe("enqueueDiscordUserMessage", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("writes a generic user-message inbox file for project-native runtimes", async () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);
    writeContract(projectPath);

    const written = await enqueueDiscordUserMessage(projectPath, {
      channelId: "channel-1",
      guildId: "guild-1",
      userId: "user-1",
      content: "watch this keyboard under 50000 won",
      renderedPrompt: "watch this keyboard under 50000 won",
      attachments: [],
    });

    expect(written).toBe(true);

    const pendingDir = path.join(projectPath, ".codex-discord", "inbox", "pending");
    const files = fs.readdirSync(pendingDir);
    expect(files).toHaveLength(1);

    const payload = JSON.parse(fs.readFileSync(path.join(pendingDir, files[0]), "utf8"));
    expect(payload.kind).toBe("user-message");
    expect(payload.channelId).toBe("channel-1");
    expect(payload.content).toBe("watch this keyboard under 50000 won");
  });
});

describe("enqueueDiscordCommand", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("writes a fixed command inbox file for structured project actions", async () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);
    writeContract(projectPath);

    const written = await enqueueDiscordCommand(projectPath, {
      channelId: "channel-1",
      guildId: "guild-1",
      userId: "user-1",
      commandId: "watch.add",
      args: {
        category: "gpu",
        price: 500000,
      },
    });

    expect(written).toBe(true);

    const pendingDir = path.join(projectPath, ".codex-discord", "inbox", "pending");
    const files = fs.readdirSync(pendingDir);
    expect(files).toHaveLength(1);

    const payload = JSON.parse(fs.readFileSync(path.join(pendingDir, files[0]), "utf8"));
    expect(payload.kind).toBe("command");
    expect(payload.commandId).toBe("watch.add");
    expect(payload.args).toEqual({
      category: "gpu",
      price: 500000,
    });
  });
});

describe("DiscordProjectTransport", () => {
  const tempDirs: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("delivers outbox messages only for channels with an explicit non-generic mode", async () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);
    writeContract(projectPath);

    const pendingDir = path.join(projectPath, ".codex-discord", "outbox", "pending");
    fs.mkdirSync(pendingDir, { recursive: true });
    fs.writeFileSync(
      path.join(pendingDir, "msg-1.json"),
      JSON.stringify({
        version: 1,
        id: "msg-1",
        kind: "message",
        channelId: "channel-1",
        createdAt: "2026-05-26T00:00:00.000Z",
        discordPayload: {
          content: "Price alert matched.",
        },
      }),
    );

    vi.mocked(getAllProjects).mockReturnValue([
      {
        channel_id: "channel-1",
        guild_id: "guild-1",
        project_path: projectPath,
        auto_approve: 0,
        created_at: "2026-05-26T00:00:00.000Z",
      },
    ]);
    vi.mocked(getEffectiveChannelAgentType).mockReturnValue("stock-trading");

    const send = vi.fn().mockResolvedValue(undefined);
    const client = {
      channels: {
        fetch: vi.fn().mockResolvedValue({ send }),
      },
    } as any;

    const transport = new DiscordProjectTransport();
    await transport.pollOnce(client);

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        content: "Price alert matched.",
      }),
    );

    const sentDir = path.join(projectPath, ".codex-discord", "outbox", "sent");
    expect(fs.readdirSync(sentDir)).toHaveLength(1);
    expect(fs.readdirSync(pendingDir)).toHaveLength(0);
  });

  it("writes inbox question responses after a runtime outbox question is answered", async () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);
    writeContract(projectPath);

    const pendingDir = path.join(projectPath, ".codex-discord", "outbox", "pending");
    fs.mkdirSync(pendingDir, { recursive: true });
    fs.writeFileSync(
      path.join(pendingDir, "question-1.json"),
      JSON.stringify({
        version: 1,
        id: "question-1",
        kind: "question",
        channelId: "channel-1",
        createdAt: "2026-05-26T00:00:00.000Z",
        question: {
          id: "watch-action",
          header: "Watch setup",
          question: "Which action should trigger the alert?",
          options: [
            { label: "Buy", description: "Alert when the price is low enough to buy." },
            { label: "Sell", description: "Alert when the price is high enough to sell." },
          ],
        },
      }),
    );

    vi.mocked(getAllProjects).mockReturnValue([
      {
        channel_id: "channel-1",
        guild_id: "guild-1",
        project_path: projectPath,
        auto_approve: 0,
        created_at: "2026-05-26T00:00:00.000Z",
      },
    ]);
    vi.mocked(getEffectiveChannelAgentType).mockReturnValue("stock-trading");

    const send = vi.fn().mockResolvedValue(undefined);
    const client = {
      channels: {
        fetch: vi.fn().mockResolvedValue({ send }),
      },
    } as any;

    const transport = new DiscordProjectTransport();
    await transport.pollOnce(client);

    expect(send).toHaveBeenCalledTimes(1);
    expect(transport.resolveQuestion("question-1", "Buy")).toBe(true);

    const inboxPendingDir = path.join(projectPath, ".codex-discord", "inbox", "pending");
    const files = fs.readdirSync(inboxPendingDir);
    expect(files).toHaveLength(1);

    const payload = JSON.parse(fs.readFileSync(path.join(inboxPendingDir, files[0]), "utf8"));
    expect(payload.kind).toBe("question-response");
    expect(payload.questionId).toBe("watch-action");
    expect(payload.answer).toBe("Buy");
  });

  it("skips runtime contract polling for github-ai-review channels", async () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);
    writeContract(projectPath);

    const pendingDir = path.join(projectPath, ".codex-discord", "outbox", "pending");
    fs.mkdirSync(pendingDir, { recursive: true });
    fs.writeFileSync(
      path.join(pendingDir, "msg-1.json"),
      JSON.stringify({
        version: 1,
        id: "msg-1",
        kind: "message",
        channelId: "channel-1",
        createdAt: "2026-05-26T00:00:00.000Z",
        discordPayload: {
          content: "Should stay untouched.",
        },
      }),
    );

    vi.mocked(getAllProjects).mockReturnValue([
      {
        channel_id: "channel-1",
        guild_id: "guild-1",
        project_path: projectPath,
        auto_approve: 0,
        created_at: "2026-05-26T00:00:00.000Z",
      },
    ]);
    vi.mocked(getEffectiveChannelAgentType).mockReturnValue("github-ai-review");

    const send = vi.fn().mockResolvedValue(undefined);
    const client = {
      channels: {
        fetch: vi.fn().mockResolvedValue({ send }),
      },
    } as any;

    const transport = new DiscordProjectTransport();
    await transport.pollOnce(client);

    expect(send).not.toHaveBeenCalled();
    expect(fs.readdirSync(pendingDir)).toHaveLength(1);
  });

  it("skips runtime contract polling for generic channels", async () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);
    writeContract(projectPath);

    const pendingDir = path.join(projectPath, ".codex-discord", "outbox", "pending");
    fs.mkdirSync(pendingDir, { recursive: true });
    fs.writeFileSync(
      path.join(pendingDir, "msg-1.json"),
      JSON.stringify({
        version: 1,
        id: "msg-1",
        kind: "message",
        channelId: "channel-1",
        createdAt: "2026-05-26T00:00:00.000Z",
        discordPayload: {
          content: "Should stay untouched in generic mode.",
        },
      }),
    );

    vi.mocked(getAllProjects).mockReturnValue([
      {
        channel_id: "channel-1",
        guild_id: "guild-1",
        project_path: projectPath,
        auto_approve: 0,
        created_at: "2026-05-26T00:00:00.000Z",
      },
    ]);
    vi.mocked(getEffectiveChannelAgentType).mockReturnValue(null);

    const send = vi.fn().mockResolvedValue(undefined);
    const client = {
      channels: {
        fetch: vi.fn().mockResolvedValue({ send }),
      },
    } as any;

    const transport = new DiscordProjectTransport();
    await transport.pollOnce(client);

    expect(send).not.toHaveBeenCalled();
    expect(fs.readdirSync(pendingDir)).toHaveLength(1);
  });

  it("delivers structured command results for generic channels that expose commands.json", async () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);
    writeContract(projectPath);
    writeCommandsManifest(projectPath, {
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

    const pendingDir = path.join(projectPath, ".codex-discord", "outbox", "pending");
    fs.mkdirSync(pendingDir, { recursive: true });
    fs.writeFileSync(
      path.join(pendingDir, "result-1.json"),
      JSON.stringify({
        version: 1,
        id: "result-1",
        kind: "result",
        channelId: "channel-1",
        commandId: "watch.add",
        createdAt: "2026-05-26T00:00:00.000Z",
        ok: true,
        text: "watch added",
      }),
    );

    vi.mocked(getAllProjects).mockReturnValue([
      {
        channel_id: "channel-1",
        guild_id: "guild-1",
        project_path: projectPath,
        auto_approve: 0,
        created_at: "2026-05-26T00:00:00.000Z",
      },
    ]);
    vi.mocked(getEffectiveChannelAgentType).mockReturnValue(null);

    const send = vi.fn().mockResolvedValue(undefined);
    const client = {
      channels: {
        fetch: vi.fn().mockResolvedValue({ send }),
      },
    } as any;

    const transport = new DiscordProjectTransport();
    await transport.pollOnce(client);

    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("watch added"),
      }),
    );

    const sentDir = path.join(projectPath, ".codex-discord", "outbox", "sent");
    expect(fs.readdirSync(sentDir)).toHaveLength(1);
    expect(fs.readdirSync(pendingDir)).toHaveLength(0);
  });
});
