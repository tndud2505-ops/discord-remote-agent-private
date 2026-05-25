import { describe, expect, it, vi, beforeEach } from "vitest";

vi.mock("../../db/database.js", () => ({
  getChannelAgentType: vi.fn(),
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

vi.mock("../../domain/used-market-full.js", () => ({
  handleUsedMarketWatchMessage: vi.fn(),
}));

vi.mock("../../domain/github-ai-review.js", () => ({
  handleGithubAiReviewMessage: vi.fn(),
}));

import { handleMessage } from "./message.js";
import { getChannelAgentType, getProject } from "../../db/database.js";
import { sessionManager } from "../../codex/session-manager.js";
import { handleUsedMarketWatchMessage } from "../../domain/used-market-full.js";
import { handleGithubAiReviewMessage } from "../../domain/github-ai-review.js";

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

describe("handleMessage used-market-full bridge", () => {
  beforeEach(() => {
    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:/DeVelop/used-market-full-docs-workspace/used_market_gemini_cli_full_docs",
      auto_approve: 0,
      created_at: new Date().toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue("used-market-full");
    vi.mocked(handleUsedMarketWatchMessage).mockReset();
    vi.mocked(sessionManager.sendMessage).mockReset();
  });

  it("stops before Codex session routing when the used-market bridge handles the message", async () => {
    vi.mocked(handleUsedMarketWatchMessage).mockResolvedValue(true);
    const message = createMessage("Set a RAM price alert below 40000 won");

    await handleMessage(message);

    expect(handleUsedMarketWatchMessage).toHaveBeenCalledTimes(1);
    expect(sessionManager.sendMessage).not.toHaveBeenCalled();
  });

  it("falls back to Codex session routing for non-watch used-market messages", async () => {
    vi.mocked(handleUsedMarketWatchMessage).mockResolvedValue(false);
    const message = createMessage("Summarize recent SSD 1TB prices");

    await handleMessage(message);

    expect(handleUsedMarketWatchMessage).toHaveBeenCalledTimes(1);
    expect(sessionManager.sendMessage).toHaveBeenCalledTimes(1);
  });
});

describe("handleMessage github-ai-review bridge", () => {
  beforeEach(() => {
    vi.mocked(getProject).mockReturnValue({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: "C:/DeVelop/searching_github_issue",
      auto_approve: 0,
      created_at: new Date().toISOString(),
    });
    vi.mocked(getChannelAgentType).mockReturnValue("github-ai-review");
    vi.mocked(handleGithubAiReviewMessage).mockReset();
    vi.mocked(sessionManager.sendMessage).mockReset();
  });

  it("stops before normal Codex routing when the GitHub review bridge handles the message", async () => {
    vi.mocked(handleGithubAiReviewMessage).mockResolvedValue(true);
    const message = createMessage("오늘 핫한 AI 에이전트 프로젝트 알려줘");

    await handleMessage(message);

    expect(handleGithubAiReviewMessage).toHaveBeenCalledWith(message, "C:/DeVelop/searching_github_issue");
    expect(sessionManager.sendMessage).not.toHaveBeenCalled();
  });

  it("falls back to Codex session routing for non-review GitHub agent messages", async () => {
    vi.mocked(handleGithubAiReviewMessage).mockResolvedValue(false);
    const message = createMessage("선정 기준을 바꾸자");

    await handleMessage(message);

    expect(handleGithubAiReviewMessage).toHaveBeenCalledTimes(1);
    expect(sessionManager.sendMessage).toHaveBeenCalledTimes(1);
  });
});
