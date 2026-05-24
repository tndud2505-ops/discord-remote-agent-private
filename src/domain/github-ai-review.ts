import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Message, TextChannel } from "discord.js";
import { sessionManager } from "../codex/session-manager.js";
import { getConfig } from "../utils/config.js";

interface GithubAiReviewPayload {
  runId: string;
  generatedAt: string;
  policy: {
    limit: number;
    repeatDays: number;
    ranking: "stars-first" | "fresh-first";
    scope: "broad-ai-agent" | "mcp" | "coding-agent" | "workflow" | "multi-agent";
    period: "today" | "week" | "month" | "all";
    includeReviewed: boolean;
    requestText?: string;
  };
  repos: unknown[];
  warnings: string[];
}

export interface GithubAiReviewRequestOptions {
  period: "today" | "week" | "month" | "all";
  focus: "all" | "mcp" | "coding-agent" | "workflow" | "multi-agent";
  limit: number;
  repeatDays: number;
  includeReviewed: boolean;
  ranking: "stars-first" | "fresh-first";
  requestText: string;
}

const CLI_RELATIVE_PATH = path.join("dist", "index.js");

const TODAY_OR_NOW_PATTERN = /(?:today|now|\uC624\uB298|\uC694\uC998|\uC774\uBC88\uC8FC|\uC774\uBC88\uB2EC|\uCD5C\uADFC)/i;
const SHOW_OR_REVIEW_PATTERN =
  /(?:show|tell|please|review|recommend|hot|\uC54C\uB824|\uBCF4\uC5EC|\uB9AC\uBDF0|\uCD94\uCC9C|\uD56B\uD55C)/i;
const REVIEW_DOMAIN_PATTERN =
  /(?:github|ai|agent|repo|repository|mcp|coding|workflow|multi-agent|\uAE43\uD5C8\uBE0C|\uC5D0\uC774\uC804\uD2B8|\uD504\uB85C\uC81D\uD2B8|\uCF54\uB529|\uC6CC\uD06C\uD50C\uB85C\uC6B0|\uBA40\uD2F0)/i;
const EXPLICIT_REVIEW_PATTERN =
  /(?:github|ai|agent|repo|repository|mcp|coding|workflow|multi-agent|\uAE43\uD5C8\uBE0C|\uC5D0\uC774\uC804\uD2B8|\uCF54\uB529|\uC6CC\uD06C\uD50C\uB85C\uC6B0|\uBA40\uD2F0).*(?:today|week|month|review|recommend|hot|show|tell|\uC624\uB298|\uC774\uBC88\uC8FC|\uC774\uBC88\uB2EC|\uC694\uC998|\uB9AC\uBDF0|\uCD94\uCC9C|\uD56B\uD55C|\uC54C\uB824|\uBCF4\uC5EC)|(?:today|week|month|review|recommend|hot|show|tell|\uC624\uB298|\uC774\uBC88\uC8FC|\uC774\uBC88\uB2EC|\uC694\uC998|\uB9AC\uBDF0|\uCD94\uCC9C|\uD56B\uD55C|\uC54C\uB824|\uBCF4\uC5EC).*(?:github|ai|agent|repo|repository|mcp|coding|workflow|multi-agent|\uAE43\uD5C8\uBE0C|\uC5D0\uC774\uC804\uD2B8|\uCF54\uB529|\uC6CC\uD06C\uD50C\uB85C\uC6B0|\uBA40\uD2F0)/i;
const HELP_PATTERN =
  /(?:help|usage|examples?|\uB3C4\uC6C0\uB9D0|\uC608\uC2DC|\uBB50\uB77C\uACE0\s*\uBB3C\uC5B4|\uC5B4\uB5BB\uAC8C\s*\uBB3C\uC5B4|\uBB38\uC9C8\uBB38)/i;
const HELP_MESSAGE = [
  "\uC678\uC6B8 \uD544\uC694 \uC5C6\uC5B4\uC694. \uADF8\uB0E5 \uC790\uC5F0\uC5B4\uB85C \uB9D0\uD558\uBA74 \uAC80\uC0C9 \uAE30\uC900\uC744 \uB9DE\uCD9C\uAC8C\uC694.",
  "",
  "- \uC694\uC998 \uD56B\uD55C AI \uC5D0\uC774\uC804\uD2B8 \uD504\uB85C\uC81D\uD2B8 \uC54C\uB824\uC918",
  "- \uC774\uBC88\uB2EC MCP \uC704\uC8FC\uB85C 10\uAC1C \uBCF4\uC5EC\uC918",
  "- \uCF54\uB529 \uC5D0\uC774\uC804\uD2B8\uB9CC \uC0C8\uB85C \uB728\uB294 \uAC70 \uCD94\uCC9C\uD574\uC918",
  "- \uC774\uBC88\uC8FC \uBA40\uD2F0\uC5D0\uC774\uC804\uD2B8 \uD504\uB85C\uC81D\uD2B8 \uBCF4\uC5EC\uC918",
  "- \uC774\uBBF8 \uC18C\uAC1C\uD55C \uAC83\uB3C4 \uD3EC\uD568\uD574\uC11C \uB2E4\uC2DC \uBCF4\uC5EC\uC918",
].join("\n");

function hasBuiltGithubAiReviewCli(projectPath: string): boolean {
  return fs.existsSync(path.join(projectPath, CLI_RELATIVE_PATH));
}

export function resolveGithubAiReviewProjectPath(projectPath: string, configuredProjectPath?: string): string {
  const siblingRuntimePath = path.resolve(projectPath, "..", "searching_github_issue");
  const candidates = [configuredProjectPath, projectPath, siblingRuntimePath].filter((candidate): candidate is string =>
    Boolean(candidate),
  );

  return candidates.find(hasBuiltGithubAiReviewCli) ?? configuredProjectPath ?? projectPath;
}

export function isGithubAiReviewRequest(text: string): boolean {
  const normalized = text.trim().toLowerCase();
  const asksToday = TODAY_OR_NOW_PATTERN.test(normalized);
  const asksToShow = SHOW_OR_REVIEW_PATTERN.test(normalized);
  const hasDomain = REVIEW_DOMAIN_PATTERN.test(normalized);

  return (asksToday && asksToShow) || (hasDomain && EXPLICIT_REVIEW_PATTERN.test(normalized));
}

export function isGithubAiReviewHelpRequest(text: string): boolean {
  return HELP_PATTERN.test(text.trim().toLowerCase());
}

function clampLimit(value: number, fallback: number): number {
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.max(Math.trunc(value), 1), 20);
}

function parseRequestedLimit(text: string, fallback: number): number {
  const digitMatch = text.match(/(\d{1,2})\s*(?:\uAC1C|repos?|repositories?)?/i);
  if (digitMatch) {
    return clampLimit(Number.parseInt(digitMatch[1], 10), fallback);
  }

  const wordNumbers: Array<[RegExp, number]> = [
    [/(?:ten|\uC5F4)\s*(?:\uAC1C)?/i, 10],
    [/(?:five|\uB2E4\uC12F)\s*(?:\uAC1C)?/i, 5],
    [/(?:three|\uC138)\s*(?:\uAC1C)?/i, 3],
  ];
  for (const [pattern, limit] of wordNumbers) {
    if (pattern.test(text)) return clampLimit(limit, fallback);
  }

  return fallback;
}

function readPositiveEnvInteger(name: string, fallback: number): number {
  const parsed = Number.parseInt(process.env[name] ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function parseGithubAiReviewRequest(
  text: string,
  defaults: { defaultLimit: number; defaultRepeatDays: number },
): GithubAiReviewRequestOptions {
  const normalized = text.trim().toLowerCase();
  const hasStrictTodaySignal = /(?:today\s+(?:new|fresh)|new\s+today|\uC624\uB298.*(?:\uC0C8\uB85C|\uC2E0\uADDC|\uB098\uC628|\uC62C\uB77C|\uB728))/i.test(normalized);
  const period = /(?:week|\uC774\uBC88\uC8FC|\uCD5C\uADFC\s*7|7\s*\uC77C)/i.test(normalized)
    ? "week"
    : /(?:month|\uC774\uBC88\uB2EC|\uCD5C\uADFC\s*30|30\s*\uC77C|\uC694\uC998|\uD2B8\uB80C\uB4DC)/i.test(normalized)
      ? "month"
      : hasStrictTodaySignal
        ? "today"
        : "month";
  const focus = /(?:mcp|model context protocol|\uBAA8\uB378\s*\uCEE8\uD14D\uC2A4\uD2B8)/i.test(normalized)
    ? "mcp"
    : /(?:coding[-\s]?agent|terminal[-\s]?agent|\uCF54\uB529\s*\uC5D0\uC774\uC804\uD2B8)/i.test(normalized)
      ? "coding-agent"
      : /(?:multi[-\s]?agent|\uBA40\uD2F0\s*\uC5D0\uC774\uC804\uD2B8|\uB2E4\uC911\s*\uC5D0\uC774\uC804\uD2B8)/i.test(normalized)
        ? "multi-agent"
        : /(?:workflow|automation|\uC6CC\uD06C\uD50C\uB85C\uC6B0|\uC790\uB3D9\uD654)/i.test(normalized)
          ? "workflow"
          : "all";
  const includeReviewed =
    /(?:include reviewed|show again|again|previous|already|\uC774\uBBF8\s*\uC18C\uAC1C|\uC804\uC5D0\s*\uC18C\uAC1C|\uB2E4\uC2DC|\uD3EC\uD568)/i.test(normalized);
  const ranking = /(?:fresh|new|recent|newly|rising|\uC0C8\uB85C|\uC2E0\uADDC|\uCD5C\uADFC\uC131|\uB728)/i.test(normalized)
    ? "fresh-first"
    : "stars-first";

  return {
    period,
    focus,
    limit: parseRequestedLimit(normalized, defaults.defaultLimit),
    repeatDays: defaults.defaultRepeatDays,
    includeReviewed,
    ranking,
    requestText: text,
  };
}

export function buildGithubAiReviewPrompt(payload: GithubAiReviewPayload): string {
  return [
    "[Daily GitHub AI Review]",
    "Write a concise Korean Discord briefing from the candidate JSON below.",
    "Do not browse, search, install, run, or verify repositories unless the user explicitly asks later.",
    "Use only the supplied JSON for stars, forks, descriptions, topics, README excerpts, warnings, and policy.",
    "If the JSON contains agentSkillbook, use it as reusable review guidance and mention when a repo matches a learned skill pattern.",
    "Format:",
    "- Title: Korean title that reflects the policy period, scope/focus, and limit.",
    "- For each repo: link, stars/forks, one-line summary, why it is hot, useful for what, one caution.",
    "- End with a Korean sentence that states the interpreted policy: ranking, repeat/de-dupe behavior, period, and scope.",
    "",
    "[Candidate JSON]",
    JSON.stringify(payload, null, 2),
  ].join("\n");
}

async function runGithubAiReviewCli(
  projectPath: string,
  request: GithubAiReviewRequestOptions,
  config = getConfig(),
): Promise<GithubAiReviewPayload> {
  const resolvedProjectPath = resolveGithubAiReviewProjectPath(projectPath, config.GITHUB_AI_REVIEW_PROJECT_PATH);
  const cliPath = path.join(resolvedProjectPath, CLI_RELATIVE_PATH);

  if (!fs.existsSync(cliPath)) {
    throw new Error(`GitHub AI review CLI is not built at ${cliPath}. Run npm install && npm run build in ${resolvedProjectPath}.`);
  }

  const args = [
    cliPath,
    "daily",
    "--limit",
    String(request.limit),
    "--repeat-days",
    String(request.repeatDays),
    "--period",
    request.period,
    "--focus",
    request.focus,
    "--ranking",
    request.ranking,
    "--request",
    request.requestText,
    "--json",
  ];

  if (request.includeReviewed) {
    args.push("--include-reviewed");
  }

  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: resolvedProjectPath,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });

    let stdout = "";
    let stderr = "";

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });

    child.once("error", reject);
    child.once("exit", (code) => {
      if (code !== 0) {
        reject(new Error(stderr.trim() || stdout.trim() || `github-ai-review CLI exited with code ${code ?? "unknown"}`));
        return;
      }

      try {
        resolve(JSON.parse(stdout.trim()) as GithubAiReviewPayload);
      } catch (error) {
        reject(new Error(`Failed to parse github-ai-review CLI output: ${(error as Error).message}`));
      }
    });
  });
}

function isTextChannel(channel: Message["channel"]): channel is TextChannel {
  return Boolean(channel && "send" in channel);
}

export interface GithubAiReviewMessageDeps {
  runCli?: (projectPath: string, request: GithubAiReviewRequestOptions) => Promise<GithubAiReviewPayload>;
  sendMessage?: typeof sessionManager.sendMessage;
  isActive?: typeof sessionManager.isActive;
}

export async function handleGithubAiReviewMessage(
  message: Message,
  projectPath: string,
  deps: GithubAiReviewMessageDeps = {},
): Promise<boolean> {
  if (!isTextChannel(message.channel)) {
    return false;
  }

  if (isGithubAiReviewHelpRequest(message.content)) {
    await message.reply(HELP_MESSAGE);
    return true;
  }

  if (!isGithubAiReviewRequest(message.content)) {
    return false;
  }

  const isActive = deps.isActive ?? sessionManager.isActive.bind(sessionManager);
  if (isActive(message.channelId)) {
    await message.reply("GitHub AI review is already running in this channel. Please wait for the current Codex task to finish.");
    return true;
  }

  const runCli = deps.runCli ?? runGithubAiReviewCli;
  const sendMessage = deps.sendMessage ?? sessionManager.sendMessage.bind(sessionManager);
  const request = parseGithubAiReviewRequest(message.content, {
    defaultLimit: readPositiveEnvInteger("GITHUB_AI_REVIEW_LIMIT", 5),
    defaultRepeatDays: readPositiveEnvInteger("GITHUB_AI_REVIEW_REPEAT_DAYS", 30),
  });

  try {
    await message.reply("Collecting GitHub AI-agent candidates for your request...");
    const payload = await runCli(projectPath, request);
    await sendMessage(message.channel, buildGithubAiReviewPrompt(payload), { freshSession: true });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    await message.reply(`GitHub AI review failed: ${reason}`);
  }

  return true;
}
