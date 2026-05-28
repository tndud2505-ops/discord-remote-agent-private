import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

vi.mock("../db/database.js", () => ({
  upsertSession: vi.fn(),
  updateSessionStatus: vi.fn(),
  getProject: vi.fn(),
  getSession: vi.fn(),
  getChannelAgentType: vi.fn(),
  getAgentPromptOverride: vi.fn(() => undefined),
  setAutoApprove: vi.fn(),
}));

vi.mock("../utils/config.js", () => ({
  getConfig: () => ({ SHOW_COST: false }),
}));

vi.mock("../utils/i18n.js", () => ({
  L: (en: string, _kr: string) => en,
}));

vi.mock("./app-server-client.js", () => ({
  codexAppServer: {
    ensureStarted: vi.fn(),
    on: vi.fn(),
    startThread: vi.fn(),
    resumeThread: vi.fn(),
    startTurn: vi.fn(),
    respond: vi.fn(),
    interruptTurn: vi.fn(),
  },
}));

import { getChannelAgentType, getProject, getSession, upsertSession } from "../db/database.js";
import { codexAppServer } from "./app-server-client.js";
import { SessionManager } from "./session-manager.js";
import { createStopButton, splitMessage } from "./output-formatter.js";

function createFakeMessage() {
  return {
    edit: vi.fn().mockResolvedValue(undefined),
  };
}

describe("SessionManager streaming output", () => {
  let now = 0;
  const tempDirs: string[] = [];

  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(Date, "now").mockImplementation(() => now);
  });

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
    vi.restoreAllMocks();
  });

  it("accumulates agent deltas instead of replacing earlier text", async () => {
    const manager = new SessionManager();
    const firstMessage = createFakeMessage();
    const channel = {
      id: "channel-1",
      send: vi.fn(),
    } as any;

    (manager as any).sessions.set("channel-1", {
      channelId: "channel-1",
      channel,
      threadId: "thread-1",
      turnId: "turn-1",
      dbId: "db-1",
    });

    (manager as any).streamState.set("channel-1", {
      buffer: "",
      messages: [firstMessage],
      lastEditTime: 0,
      stopRow: createStopButton("channel-1"),
      startedAt: 0,
      lastActivity: "Thinking...",
      toolUseCount: 0,
      heartbeat: setInterval(() => {}, 60_000),
      hasTextOutput: false,
      lastError: null,
    });

    now = 2_000;
    await (manager as any).handleNotification({
      method: "item/agentMessage/delta",
      params: { threadId: "thread-1", delta: "저는 " },
    });

    now = 4_000;
    await (manager as any).handleNotification({
      method: "item/agentMessage/delta",
      params: { threadId: "thread-1", delta: "Codex입니다." },
    });

    expect(firstMessage.edit).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: "저는 Codex입니다." }),
    );
    expect(channel.send).not.toHaveBeenCalled();

    clearInterval((manager as any).streamState.get("channel-1").heartbeat);
  });

  it("keeps earlier chunks and sends only newly needed Discord messages", async () => {
    const manager = new SessionManager();
    const firstMessage = createFakeMessage();
    const sentMessages: Array<ReturnType<typeof createFakeMessage>> = [];
    const channel = {
      id: "channel-2",
      send: vi.fn().mockImplementation(async () => {
        const message = createFakeMessage();
        sentMessages.push(message);
        return message;
      }),
    } as any;

    (manager as any).sessions.set("channel-2", {
      channelId: "channel-2",
      channel,
      threadId: "thread-2",
      turnId: "turn-2",
      dbId: "db-2",
    });

    (manager as any).streamState.set("channel-2", {
      buffer: "",
      messages: [firstMessage],
      lastEditTime: 0,
      stopRow: createStopButton("channel-2"),
      startedAt: 0,
      lastActivity: "Thinking...",
      toolUseCount: 0,
      heartbeat: setInterval(() => {}, 60_000),
      hasTextOutput: false,
      lastError: null,
    });

    const firstDelta = "a".repeat(1890);
    const secondDelta = "\n" + "b".repeat(80);

    now = 2_000;
    await (manager as any).handleNotification({
      method: "item/agentMessage/delta",
      params: { threadId: "thread-2", delta: firstDelta },
    });

    now = 4_000;
    await (manager as any).handleNotification({
      method: "item/agentMessage/delta",
      params: { threadId: "thread-2", delta: secondDelta },
    });

    const chunks = splitMessage(firstDelta + secondDelta);
    expect(chunks).toHaveLength(2);
    expect(firstMessage.edit).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: chunks[0] }),
    );
    expect(channel.send).toHaveBeenCalledTimes(1);
    expect(sentMessages[0].edit).not.toHaveBeenCalled();

    clearInterval((manager as any).streamState.get("channel-2").heartbeat);
  });

  it("uploads generated media referenced in the final assistant output", async () => {
    const manager = new SessionManager();
    const projectPath = fs.mkdtempSync(path.join(os.tmpdir(), "codex-discord-session-"));
    const mediaPath = path.join(projectPath, "output", "preview.mp4");
    tempDirs.push(projectPath);

    fs.mkdirSync(path.dirname(mediaPath), { recursive: true });
    fs.writeFileSync(mediaPath, "video");

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-3",
      project_path: projectPath,
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });

    const firstMessage = createFakeMessage();
    const channel = {
      id: "channel-3",
      send: vi.fn().mockImplementation(async () => createFakeMessage()),
    } as any;

    (manager as any).sessions.set("channel-3", {
      channelId: "channel-3",
      channel,
      threadId: "thread-3",
      turnId: "turn-3",
      dbId: "db-3",
    });

    (manager as any).streamState.set("channel-3", {
      buffer: "Created `output/preview.mp4` for review.",
      messages: [firstMessage],
      lastEditTime: 0,
      stopRow: createStopButton("channel-3"),
      startedAt: 0,
      lastActivity: "Thinking...",
      toolUseCount: 0,
      heartbeat: setInterval(() => {}, 60_000),
      hasTextOutput: true,
      lastError: null,
    });

    now = 2_000;
    await (manager as any).handleNotification({
      method: "turn/completed",
      params: { threadId: "thread-3", turn: { status: "completed" } },
    });

    expect(channel.send).toHaveBeenCalledWith(
      expect.objectContaining({
        files: [mediaPath],
      }),
    );
  });

  it("retries in a fresh session when a saved thread is stale", async () => {
    const manager = new SessionManager();
    const channel = {
      id: "channel-stale",
      send: vi.fn().mockResolvedValue(createFakeMessage()),
    } as any;

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-stale",
      project_path: "C:\\DeVelop\\KIWOM",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    vi.mocked(getSession).mockReturnValue({
      id: "db-session-1",
      channel_id: "channel-stale",
      session_id: "missing-thread",
      status: "idle",
      last_activity: null,
      created_at: new Date(0).toISOString(),
    });
    vi.mocked(codexAppServer.resumeThread).mockRejectedValue(new Error("thread not found"));
    vi.mocked(codexAppServer.startThread).mockResolvedValue({ id: "fresh-thread" });
    vi.mocked(codexAppServer.startTurn).mockResolvedValue({ id: "fresh-turn" });

    await manager.sendMessage(channel, "status please");

    expect(codexAppServer.resumeThread).toHaveBeenCalledWith("missing-thread");
    expect(codexAppServer.startThread).toHaveBeenCalledWith("C:\\DeVelop\\KIWOM");
    expect(upsertSession).toHaveBeenCalledWith("db-session-1", "channel-stale", null, "idle");
    expect(upsertSession).toHaveBeenCalledWith("db-session-1", "channel-stale", "fresh-thread", "online");
    expect(codexAppServer.startTurn).toHaveBeenCalledWith(
      "fresh-thread",
      expect.stringContaining("[Channel agent profile]"),
    );
    expect(channel.send).toHaveBeenCalledWith(expect.stringContaining("retry this request in a fresh Codex session now"));

    const stream = (manager as any).streamState.get("channel-stale");
    clearInterval(stream.heartbeat);
  });

  it("wraps normal messages with the selected domain guide", async () => {
    const manager = new SessionManager();
    const channel = {
      id: "channel-kiwoom",
      send: vi.fn().mockResolvedValue(createFakeMessage()),
    } as any;

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-kiwoom",
      project_path: "C:\\DeVelop\\KIWOM",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    vi.mocked(getSession).mockReturnValue(undefined);
    vi.mocked(getChannelAgentType).mockReturnValue("kiwoom");
    vi.mocked(codexAppServer.startThread).mockResolvedValue({ id: "thread-kiwoom" });
    vi.mocked(codexAppServer.startTurn).mockResolvedValue({ id: "turn-kiwoom" });

    await manager.sendMessage(channel, "prepare safely");

    expect(codexAppServer.startTurn).toHaveBeenCalledWith(
      "thread-kiwoom",
      expect.stringContaining("[Project-native execution guide]"),
    );
    expect(vi.mocked(codexAppServer.startTurn).mock.calls[0][1]).toContain("Kiwoom");
    expect(vi.mocked(codexAppServer.startTurn).mock.calls[0][1]).toContain("prepare safely");

    const stream = (manager as any).streamState.get("channel-kiwoom");
    clearInterval(stream.heartbeat);
  });

  it("adds generic list and JSON guidance when no visible specialized mode is selected", async () => {
    const manager = new SessionManager();
    const channel = {
      id: "channel-generic",
      send: vi.fn().mockResolvedValue(createFakeMessage()),
    } as any;

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-generic",
      project_path: "C:\\DeVelop\\generic_repo",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    vi.mocked(getSession).mockReturnValue(undefined);
    vi.mocked(getChannelAgentType).mockReturnValue(null as any);
    vi.mocked(codexAppServer.startThread).mockResolvedValue({ id: "thread-generic" });
    vi.mocked(codexAppServer.startTurn).mockResolvedValue({ id: "turn-generic" });

    await manager.sendMessage(channel, "find 5 MCP tools and return JSON");

    const prompt = vi.mocked(codexAppServer.startTurn).mock.calls[0][1];
    expect(prompt).toContain("[Generic response shape]");
    expect(prompt).toContain("valid JSON");
    expect(prompt).toContain("ranked lists");
    expect(prompt).toContain("find 5 MCP tools and return JSON");

    const stream = (manager as any).streamState.get("channel-generic");
    clearInterval(stream.heartbeat);
  });

  it("uses a compact follow-up prompt when resuming an existing thread", async () => {
    const manager = new SessionManager();
    const channel = {
      id: "channel-follow-up",
      send: vi.fn().mockResolvedValue(createFakeMessage()),
    } as any;

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-follow-up",
      project_path: "C:\\DeVelop\\KIWOM",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    vi.mocked(getSession).mockReturnValue({
      id: "db-session-follow-up",
      channel_id: "channel-follow-up",
      session_id: "thread-follow-up",
      status: "idle",
      last_activity: null,
      created_at: new Date(0).toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue("kiwoom");
    vi.mocked(codexAppServer.resumeThread).mockResolvedValue({ id: "thread-follow-up" } as any);
    vi.mocked(codexAppServer.startTurn).mockResolvedValue({ id: "turn-follow-up" });

    await manager.sendMessage(channel, "continue from the previous answer");

    const prompt = vi.mocked(codexAppServer.startTurn).mock.calls[0][1];
    expect(prompt).toContain("[Discord follow-up]");
    expect(prompt).toContain("continue from the previous answer");
    expect(prompt).toContain("[Discord runtime safety]");
    expect(prompt).toContain("run_real_scan.py");
    expect(prompt).toContain("single-runtime");
    expect(prompt).not.toContain("[Project-native execution guide]");

    const stream = (manager as any).streamState.get("channel-follow-up");
    clearInterval(stream.heartbeat);
  });

  it("can force a fresh Codex session even when a saved thread exists", async () => {
    const manager = new SessionManager();
    const channel = {
      id: "channel-fresh",
      send: vi.fn().mockResolvedValue(createFakeMessage()),
    } as any;

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-fresh",
      project_path: "C:\\DeVelop\\searching_github_issue",
      guild_id: "guild-1",
      auto_approve: 0,
      created_at: new Date(0).toISOString(),
    });
    vi.mocked(getSession).mockReturnValue({
      id: "db-session-fresh",
      channel_id: "channel-fresh",
      session_id: "old-thread",
      status: "idle",
      last_activity: null,
      created_at: new Date(0).toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue("github-ai-review");
    vi.mocked(codexAppServer.startThread).mockResolvedValue({ id: "new-thread" });
    vi.mocked(codexAppServer.startTurn).mockResolvedValue({ id: "turn-fresh" });

    await manager.sendMessage(channel, "daily GitHub review", { freshSession: true });

    expect(codexAppServer.resumeThread).not.toHaveBeenCalled();
    expect(codexAppServer.startThread).toHaveBeenCalledWith("C:\\DeVelop\\searching_github_issue");
    expect(upsertSession).toHaveBeenCalledWith("db-session-fresh", "channel-fresh", "new-thread", "online");
    expect(codexAppServer.startTurn).toHaveBeenCalledWith(
      "new-thread",
      expect.stringContaining("[Channel agent profile]"),
    );
    const prompt = vi.mocked(codexAppServer.startTurn).mock.calls[0][1];
    expect(prompt).toContain("[Mode entrypoint hint]");
    expect(prompt).toContain("node dist/index.js daily --limit 5 --repeat-days 30 --json");

    const stream = (manager as any).streamState.get("channel-fresh");
    clearInterval(stream.heartbeat);
  });

  it("splits long failed turn messages instead of sending an overlong Discord edit", async () => {
    const manager = new SessionManager();
    const firstMessage = createFakeMessage();
    const sentMessages: Array<ReturnType<typeof createFakeMessage>> = [];
    const channel = {
      id: "channel-long-failure",
      send: vi.fn().mockImplementation(async () => {
        const message = createFakeMessage();
        sentMessages.push(message);
        return message;
      }),
    } as any;

    (manager as any).sessions.set("channel-long-failure", {
      channelId: "channel-long-failure",
      channel,
      threadId: "thread-long-failure",
      turnId: "turn-long-failure",
      dbId: "db-long-failure",
    });

    (manager as any).streamState.set("channel-long-failure", {
      buffer: "",
      messages: [firstMessage],
      lastEditTime: 0,
      stopRow: createStopButton("channel-long-failure"),
      startedAt: 0,
      lastActivity: "Thinking...",
      toolUseCount: 0,
      heartbeat: setInterval(() => {}, 60_000),
      hasTextOutput: false,
      lastError: null,
    });

    const longDetails = "failure detail\n".repeat(250);

    await (manager as any).handleNotification({
      method: "turn/completed",
      params: {
        threadId: "thread-long-failure",
        turn: {
          status: "failed",
          error: {
            message: "Turn failed",
            additionalDetails: longDetails,
          },
        },
      },
    });

    expect(firstMessage.edit).toHaveBeenCalled();
    const firstPayload = firstMessage.edit.mock.calls[0][0];
    expect(firstPayload.content.length).toBeLessThanOrEqual(1900);
    expect(channel.send).toHaveBeenCalled();
    for (const call of channel.send.mock.calls) {
      expect(call[0].content.length).toBeLessThanOrEqual(1900);
    }
  });

  it("rejects direct Kiwoom real scan commands and asks for a single-runtime path", async () => {
    const manager = new SessionManager();
    const channel = {
      id: "channel-kiwoom-guard",
      send: vi.fn().mockResolvedValue(createFakeMessage()),
    } as any;

    (manager as any).sessions.set("channel-kiwoom-guard", {
      channelId: "channel-kiwoom-guard",
      channel,
      threadId: "thread-kiwoom-guard",
      turnId: "turn-kiwoom-guard",
      dbId: "db-kiwoom-guard",
    });

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-kiwoom-guard",
      project_path: "C:\\DeVelop\\KIWOM",
      guild_id: "guild-1",
      auto_approve: 1,
      created_at: new Date(0).toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue("kiwoom");

    await (manager as any).handleServerRequest({
      id: 123,
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: "thread-kiwoom-guard",
        command: ".\\.venv\\Scripts\\python.exe scripts\\run_real_scan.py",
      },
    });

    expect(codexAppServer.respond).toHaveBeenCalledWith(123, { decision: "cancel" });
    expect(channel.send).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("single-runtime"),
      }),
    );
  });

  it("rejects background Kiwoom real scan launch commands too", async () => {
    const manager = new SessionManager();
    const channel = {
      id: "channel-kiwoom-background",
      send: vi.fn().mockResolvedValue(createFakeMessage()),
    } as any;

    (manager as any).sessions.set("channel-kiwoom-background", {
      channelId: "channel-kiwoom-background",
      channel,
      threadId: "thread-kiwoom-background",
      turnId: "turn-kiwoom-background",
      dbId: "db-kiwoom-background",
    });

    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-kiwoom-background",
      project_path: "C:\\DeVelop\\KIWOM",
      guild_id: "guild-1",
      auto_approve: 1,
      created_at: new Date(0).toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue("kiwoom");

    await (manager as any).handleServerRequest({
      id: 124,
      method: "item/commandExecution/requestApproval",
      params: {
        threadId: "thread-kiwoom-background",
        command: "Start-Process -FilePath .\\.venv\\Scripts\\python.exe -ArgumentList 'scripts\\run_real_scan.py' -RedirectStandardOutput tmp\\scan.log",
      },
    });

    expect(codexAppServer.respond).toHaveBeenCalledWith(124, { decision: "cancel" });
    expect(channel.send).toHaveBeenCalledWith(
      expect.objectContaining({
        content: expect.stringContaining("separate KiwoomClient"),
      }),
    );
  });
});
