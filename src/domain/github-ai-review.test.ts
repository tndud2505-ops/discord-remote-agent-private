import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  buildGithubAiReviewPrompt,
  handleGithubAiReviewMessage,
  isGithubAiReviewRequest,
  parseGithubAiReviewRequest,
  resolveGithubAiReviewProjectPath,
} from "./github-ai-review.js";

const KOREAN_REVIEW_REQUEST =
  "\uC624\uB298 \uD56B\uD55C AI \uC5D0\uC774\uC804\uD2B8 \uD504\uB85C\uC81D\uD2B8 \uC54C\uB824\uC918";
const KOREAN_SHORT_REQUEST = "\uC624\uB298 \uC54C\uB824\uC918";
const KOREAN_DISCUSSION = "\uC120\uC815 \uAE30\uC900\uC744 \uBC14\uAFB8\uC790";
const KOREAN_MONTH_MCP_REPEAT_REQUEST =
  "\uC774\uBC88\uB2EC MCP \uC704\uC8FC\uB85C 10\uAC1C \uC774\uBBF8 \uC18C\uAC1C\uD55C \uAC83\uB3C4 \uB2E4\uC2DC \uBCF4\uC5EC\uC918";
const KOREAN_CODING_AGENT_REQUEST =
  "\uCF54\uB529 \uC5D0\uC774\uC804\uD2B8\uB9CC 5\uAC1C \uC0C8\uB85C \uB728\uB294 \uAC70 \uC54C\uB824\uC918";
const KOREAN_HELP_REQUEST = "\uBB50\uB77C\uACE0 \uBB3C\uC5B4\uBCF4\uBA74 \uB3FC?";

describe("isGithubAiReviewRequest", () => {
  it("detects manual daily review requests in Korean and English", () => {
    expect(isGithubAiReviewRequest(KOREAN_REVIEW_REQUEST)).toBe(true);
    expect(isGithubAiReviewRequest(KOREAN_SHORT_REQUEST)).toBe(true);
    expect(isGithubAiReviewRequest(KOREAN_MONTH_MCP_REPEAT_REQUEST)).toBe(true);
    expect(isGithubAiReviewRequest("github ai review today")).toBe(true);
  });

  it("leaves normal discussion messages for Codex routing", () => {
    expect(isGithubAiReviewRequest(KOREAN_DISCUSSION)).toBe(false);
  });
});

describe("parseGithubAiReviewRequest", () => {
  it("loosely extracts period, focus, limit, and repeat preference from Korean text", () => {
    expect(parseGithubAiReviewRequest(KOREAN_MONTH_MCP_REPEAT_REQUEST, { defaultLimit: 5, defaultRepeatDays: 30 })).toEqual({
      period: "month",
      focus: "mcp",
      limit: 10,
      repeatDays: 30,
      includeReviewed: true,
      ranking: "stars-first",
      requestText: KOREAN_MONTH_MCP_REPEAT_REQUEST,
    });
  });

  it("treats short today requests as a broad recent briefing instead of a strict command", () => {
    expect(parseGithubAiReviewRequest(KOREAN_SHORT_REQUEST, { defaultLimit: 5, defaultRepeatDays: 30 })).toMatchObject({
      period: "month",
      focus: "all",
      limit: 5,
      includeReviewed: false,
    });
  });

  it("can infer coding-agent focus and fresh-first ranking", () => {
    expect(parseGithubAiReviewRequest(KOREAN_CODING_AGENT_REQUEST, { defaultLimit: 5, defaultRepeatDays: 30 })).toMatchObject({
      period: "month",
      focus: "coding-agent",
      limit: 5,
      ranking: "fresh-first",
    });
  });
});

describe("buildGithubAiReviewPrompt", () => {
  it("asks Codex to write a concise Korean Discord review from candidate JSON only", () => {
    const prompt = buildGithubAiReviewPrompt({
      runId: "github-ai-review-2026-05-20",
      generatedAt: "2026-05-20T00:00:00.000Z",
      policy: {
        limit: 5,
        repeatDays: 30,
        ranking: "stars-first",
        scope: "broad-ai-agent",
      },
      repos: [
        {
          fullName: "openai/codex",
          url: "https://github.com/openai/codex",
          description: "Coding agent",
          stars: 100000,
          forks: 5000,
          language: "Rust",
          topics: ["coding-agent"],
          createdAt: "2025-01-01T00:00:00Z",
          pushedAt: "2026-05-19T00:00:00Z",
          readmeExcerpt: "A coding agent that works in your terminal.",
          reasonSignals: ["topic:coding-agent"],
          isFork: false,
        },
      ],
      warnings: [],
    });

    expect(prompt).toContain("Korean Discord briefing");
    expect(prompt).toContain("Do not browse");
    expect(prompt).toContain("agentSkillbook");
    expect(prompt).toContain("openai/codex");
    expect(prompt).toContain("repeat/de-dupe");
  });
});

describe("resolveGithubAiReviewProjectPath", () => {
  it("keeps the registered project path for the standalone runtime", () => {
    expect(resolveGithubAiReviewProjectPath("C:\\DeVelop\\searching_github_issue")).toBe(
      "C:\\DeVelop\\searching_github_issue",
    );
  });

  it("prefers a configured runtime path when it contains the built CLI", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "github-ai-review-"));
    try {
      const registeredPath = path.join(root, "discord_agent");
      const configuredPath = path.join(root, "review-runtime");
      fs.mkdirSync(path.join(registeredPath, "dist"), { recursive: true });
      fs.mkdirSync(path.join(configuredPath, "dist"), { recursive: true });
      fs.writeFileSync(path.join(registeredPath, "dist", "index.js"), "");
      fs.writeFileSync(path.join(configuredPath, "dist", "index.js"), "");

      expect(resolveGithubAiReviewProjectPath(registeredPath, configuredPath)).toBe(configuredPath);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("falls back to a sibling searching_github_issue runtime", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "github-ai-review-"));
    try {
      const registeredPath = path.join(root, "discord_agent");
      const siblingPath = path.join(root, "searching_github_issue");
      fs.mkdirSync(registeredPath, { recursive: true });
      fs.mkdirSync(path.join(siblingPath, "dist"), { recursive: true });
      fs.writeFileSync(path.join(siblingPath, "dist", "index.js"), "");

      expect(resolveGithubAiReviewProjectPath(registeredPath)).toBe(siblingPath);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("handleGithubAiReviewMessage", () => {
  it("runs the runtime and sends a fresh Codex session for manual review requests", async () => {
    const channel = { id: "channel-1", send: vi.fn() };
    const message = {
      content: KOREAN_SHORT_REQUEST,
      channelId: "channel-1",
      channel,
      reply: vi.fn(),
    } as any;
    const payload = {
      runId: "github-ai-review-2026-05-21",
      generatedAt: "2026-05-21T00:00:00.000Z",
      policy: {
        limit: 5,
        repeatDays: 30,
        ranking: "stars-first" as const,
        scope: "broad-ai-agent" as const,
      },
      repos: [],
      warnings: [],
    };
    const runCli = vi.fn().mockResolvedValue(payload);
    const sendMessage = vi.fn().mockResolvedValue(undefined);

    const handled = await handleGithubAiReviewMessage(message, "C:\\DeVelop\\searching_github_issue", {
      runCli,
      sendMessage,
      isActive: () => false,
    });

    expect(handled).toBe(true);
    expect(runCli).toHaveBeenCalledWith(
      "C:\\DeVelop\\searching_github_issue",
      expect.objectContaining({
        period: "month",
        focus: "all",
        limit: 5,
      }),
    );
    expect(sendMessage).toHaveBeenCalledWith(
      channel,
      expect.stringContaining("github-ai-review-2026-05-21"),
      { freshSession: true },
    );
  });

  it("does not handle non-review messages", async () => {
    const handled = await handleGithubAiReviewMessage(
      {
        content: KOREAN_DISCUSSION,
        channelId: "channel-1",
        channel: { id: "channel-1", send: vi.fn() },
        reply: vi.fn(),
      } as any,
      "C:\\DeVelop\\searching_github_issue",
      {
        runCli: vi.fn(),
        sendMessage: vi.fn(),
        isActive: () => false,
      },
    );

    expect(handled).toBe(false);
  });

  it("answers help requests with natural-language examples without running search", async () => {
    const runCli = vi.fn();
    const message = {
      content: KOREAN_HELP_REQUEST,
      channelId: "channel-1",
      channel: { id: "channel-1", send: vi.fn() },
      reply: vi.fn(),
    } as any;

    const handled = await handleGithubAiReviewMessage(message, "C:\\DeVelop\\searching_github_issue", {
      runCli,
      sendMessage: vi.fn(),
      isActive: () => false,
    });

    expect(handled).toBe(true);
    expect(runCli).not.toHaveBeenCalled();
    expect(message.reply).toHaveBeenCalledWith(expect.stringContaining("MCP"));
  });
});
