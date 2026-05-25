import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Client, Message, TextChannel } from "discord.js";
import { getProjectsByAgentType } from "../db/database.js";
import { sessionManager, type QuestionPayload } from "../codex/session-manager.js";

interface UsedMarketCliQuestion {
  id: string;
  header: string;
  question: string;
  options: Array<{ label: string; description: string }>;
}

interface UsedMarketCliHandledCompleted {
  handled: true;
  status: "completed";
  message: string;
}

interface UsedMarketCliHandledNeedsInput {
  handled: true;
  status: "needs_user_input";
  draft_id: string;
  message: string;
  questions: UsedMarketCliQuestion[];
}

interface UsedMarketCliUnhandled {
  handled: false;
  reason: "not_watch_command";
}

type UsedMarketCliMessageResponse =
  | UsedMarketCliHandledCompleted
  | UsedMarketCliHandledNeedsInput
  | UsedMarketCliUnhandled;

interface UsedMarketCliPendingAlertsResponse {
  alerts: Array<{
    id: string;
    channel_id: string;
    discord_payload: {
      content: string;
      embeds: Array<{
        title: string;
        description: string;
        color: number;
      }>;
    };
  }>;
}

const ALERT_POLL_INTERVAL_MS = 60 * 1000;
const CLI_RELATIVE_PATH = path.join("dist", "MCP", "logic", "index.js");

function isTextChannel(channel: Message["channel"]): channel is TextChannel {
  return Boolean(channel && "send" in channel);
}

async function runUsedMarketCli(projectPath: string, args: string[]): Promise<unknown> {
  const resolvedProjectPath = resolveUsedMarketProjectPath(projectPath);
  const cliArgs = [CLI_RELATIVE_PATH, ...args];

  return await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, cliArgs, {
      cwd: resolvedProjectPath,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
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
        reject(new Error(stderr.trim() || stdout.trim() || `used-market CLI exited with code ${code ?? "unknown"}`));
        return;
      }

      const trimmed = stdout.trim();
      if (!trimmed) {
        resolve({});
        return;
      }

      try {
        resolve(JSON.parse(trimmed));
      } catch (error) {
        reject(new Error(`Failed to parse used-market CLI output: ${(error as Error).message}\n${trimmed}`));
      }
    });
  });
}

export function resolveUsedMarketProjectPath(projectPath: string): string {
  if (fs.existsSync(path.join(projectPath, CLI_RELATIVE_PATH))) {
    return projectPath;
  }

  if (!fs.existsSync(projectPath) || !fs.statSync(projectPath).isDirectory()) {
    return projectPath;
  }

  const childDirs = fs
    .readdirSync(projectPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(projectPath, entry.name));

  const preferred = childDirs.find(
    (childPath) =>
      path.basename(childPath) === "used_market_gemini_cli_full_docs" &&
      fs.existsSync(path.join(childPath, CLI_RELATIVE_PATH)),
  );
  if (preferred) {
    return preferred;
  }

  const candidates = childDirs.filter((childPath) => fs.existsSync(path.join(childPath, CLI_RELATIVE_PATH)));
  return candidates.length === 1 ? candidates[0] : projectPath;
}

function toQuestionPayloads(questions: UsedMarketCliQuestion[]): QuestionPayload[] {
  return questions.map((question) => ({
    id: question.id,
    header: question.header,
    question: question.question,
    options: question.options,
  }));
}

async function resolveInteractiveQuestion(
  channel: TextChannel,
  projectPath: string,
  response: UsedMarketCliHandledNeedsInput,
): Promise<UsedMarketCliMessageResponse> {
  let current = response;

  while (current.status === "needs_user_input") {
    await channel.send(current.message);
    const answers = await sessionManager.promptQuestions(channel, channel.id, toQuestionPayloads(current.questions));
    const firstQuestion = current.questions[0];
    const answer = answers[firstQuestion.id]?.answers?.[0]?.trim() ?? "";

    if (!answer) {
      return {
        handled: true,
        status: "completed",
        message: "Watch setup was canceled because no answer was provided.",
      };
    }

    const resolved = await runUsedMarketCli(projectPath, [
      "discord-watch",
      "resolve",
      "--draft-id",
      current.draft_id,
      "--answer",
      answer,
    ]) as UsedMarketCliMessageResponse;

    if (!resolved.handled || resolved.status === "completed") {
      return resolved;
    }

    current = resolved;
  }

  return current;
}

export async function handleUsedMarketWatchMessage(message: Message, projectPath: string): Promise<boolean> {
  if (!isTextChannel(message.channel)) {
    return false;
  }

  const response = await runUsedMarketCli(projectPath, [
    "discord-watch",
    "message",
    "--channel-id",
    message.channelId,
    "--guild-id",
    message.guildId ?? "",
    "--user-id",
    message.author.id,
    "--message",
    message.content.trim(),
  ]) as UsedMarketCliMessageResponse;

  if (!response.handled) {
    return false;
  }

  if (response.status === "needs_user_input") {
    const resolved = await resolveInteractiveQuestion(message.channel, projectPath, response);
    if (resolved.handled && resolved.status === "completed") {
      await message.reply(resolved.message);
    }
    return true;
  }

  await message.reply(response.message);
  return true;
}

async function sendPendingAlertsForProject(client: Client, projectPath: string) {
  await runUsedMarketCli(projectPath, ["discord-watch", "run-once"]);
  const pending = await runUsedMarketCli(projectPath, ["discord-watch", "pending-alerts"]) as UsedMarketCliPendingAlertsResponse;

  for (const alert of pending.alerts ?? []) {
    const channel = await client.channels.fetch(alert.channel_id).catch(() => null);
    if (!channel || !("send" in channel)) {
      continue;
    }

    try {
      await channel.send(alert.discord_payload as never);
      await runUsedMarketCli(projectPath, ["discord-watch", "ack-alert", "--alert-id", alert.id]);
    } catch (error) {
      console.error(`Failed to deliver used-market alert ${alert.id}:`, error);
    }
  }
}

class UsedMarketAlertBridge {
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  start(client: Client) {
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.tick(client);
    }, ALERT_POLL_INTERVAL_MS);
    this.timer.unref?.();
    void this.tick(client);
  }

  stop() {
    if (!this.timer) {
      return;
    }

    clearInterval(this.timer);
    this.timer = null;
  }

  private async tick(client: Client) {
    if (this.running) {
      return;
    }

    this.running = true;
    try {
      const projects = getProjectsByAgentType("used-market-full");
      const uniquePaths = [...new Set(projects.map((project) => resolveUsedMarketProjectPath(project.project_path)))];
      for (const projectPath of uniquePaths) {
        await sendPendingAlertsForProject(client, projectPath);
      }
    } catch (error) {
      console.error("used-market alert bridge tick failed:", error);
    } finally {
      this.running = false;
    }
  }
}

export const usedMarketAlertBridge = new UsedMarketAlertBridge();
