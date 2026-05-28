import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Client } from "discord.js";
import { createAskUserQuestionEmbed } from "../codex/output-formatter.js";
import { getAllProjects, getEffectiveChannelAgentType } from "../db/database.js";
import type { Project } from "../db/types.js";
import { hasProjectCommandsManifest } from "./commands-manifest.js";

const CONTRACT_PATH = path.join(".codex-discord", "discord-transport.json");
const DEFAULT_ROOT = ".codex-discord";
const DEFAULT_INBOX = "inbox";
const DEFAULT_OUTBOX = "outbox";
const POLL_INTERVAL_MS = 60 * 1000;
const RETRY_DELAY_MS = 30 * 1000;
const FORCE_CODEX_SESSION_AGENT_TYPES = new Set(["github-ai-review"]);

function shouldUseProjectRuntime(agentType: string | null | undefined): boolean {
  return Boolean(agentType) && !FORCE_CODEX_SESSION_AGENT_TYPES.has(agentType);
}

function shouldPollProjectTransport(projectPath: string, agentType: string | null | undefined): boolean {
  return shouldUseProjectRuntime(agentType) || hasProjectCommandsManifest(projectPath);
}

export const RUNTIME_ASK_SELECT_PREFIX = "runtime-ask-select";
export const RUNTIME_ASK_OPTION_PREFIX = "runtime-ask-opt";
export const RUNTIME_ASK_OTHER_PREFIX = "runtime-ask-other";

interface DiscordTransportContract {
  version: number;
  rootDir?: string;
  inboxDir?: string;
  outboxDir?: string;
  syncCommand?: string[] | string;
}

interface TransportDeliveryState {
  attemptCount?: number;
  maxAttempts?: number;
  nextAttemptAt?: string;
}

interface TransportQuestionOption {
  label: string;
  description: string;
}

interface TransportQuestion {
  id: string;
  header: string;
  question: string;
  options: TransportQuestionOption[];
  multiSelect?: boolean;
}

interface TransportDiscordPayload {
  content?: string;
  embeds?: Array<Record<string, unknown>>;
  files?: string[];
}

interface TransportOutboxItemBase {
  version: number;
  id: string;
  kind: "message" | "question" | "result";
  channelId: string;
  createdAt: string;
  delivery?: TransportDeliveryState;
}

interface TransportOutboxMessage extends TransportOutboxItemBase {
  kind: "message";
  discordPayload: TransportDiscordPayload;
}

interface TransportOutboxQuestion extends TransportOutboxItemBase {
  kind: "question";
  discordPayload?: TransportDiscordPayload;
  question: TransportQuestion;
}

interface TransportOutboxResult extends TransportOutboxItemBase {
  kind: "result";
  commandId?: string;
  requestId?: string;
  ok?: boolean;
  text?: string;
  data?: unknown;
  discordPayload?: TransportDiscordPayload;
}

type TransportOutboxItem = TransportOutboxMessage | TransportOutboxQuestion | TransportOutboxResult;

interface TransportInboxAttachment {
  filePath: string;
  kind: "image" | "file";
}

interface TransportUserMessageInput {
  channelId: string;
  guildId: string;
  userId: string;
  content: string;
  renderedPrompt: string;
  attachments: TransportInboxAttachment[];
}

interface TransportCommandInput {
  channelId: string;
  guildId: string;
  userId: string;
  commandId: string;
  args: Record<string, unknown>;
  attachments?: TransportInboxAttachment[];
}

interface PendingRuntimeQuestion {
  transport: ResolvedDiscordTransport;
  channelId: string;
  outboxItemId: string;
  questionId: string;
}

export interface ResolvedDiscordTransport {
  projectPath: string;
  contractPath: string;
  rootDir: string;
  inboxPendingDir: string;
  outboxPendingDir: string;
  outboxProcessingDir: string;
  outboxSentDir: string;
  syncCommand: string[] | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readJsonFile(filePath: string): unknown | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function normalizeCommand(command: string[] | string | undefined): string[] | null {
  if (Array.isArray(command)) {
    const normalized = command.map((part) => String(part).trim()).filter(Boolean);
    return normalized.length > 0 ? normalized : null;
  }
  if (typeof command === "string" && command.trim()) {
    return [command.trim()];
  }
  return null;
}

function ensureTransportDirectories(transport: ResolvedDiscordTransport): void {
  fs.mkdirSync(transport.inboxPendingDir, { recursive: true });
  fs.mkdirSync(transport.outboxPendingDir, { recursive: true });
  fs.mkdirSync(transport.outboxProcessingDir, { recursive: true });
  fs.mkdirSync(transport.outboxSentDir, { recursive: true });
}

function writeJsonFile(targetPath: string, payload: unknown): void {
  const dir = path.dirname(targetPath);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = path.join(dir, `${path.basename(targetPath)}.${randomUUID()}.tmp`);
  fs.writeFileSync(tempPath, JSON.stringify(payload, null, 2));
  fs.renameSync(tempPath, targetPath);
}

function buildPendingFilePath(dir: string, id: string): string {
  return path.join(dir, `${Date.now()}-${id}.json`);
}

function parseDiscordPayload(payload: unknown): TransportDiscordPayload | undefined {
  if (!isObject(payload)) {
    return undefined;
  }

  return {
    content: typeof payload.content === "string" ? payload.content : undefined,
    embeds: Array.isArray(payload.embeds)
      ? payload.embeds.filter((entry): entry is Record<string, unknown> => isObject(entry))
      : undefined,
    files: Array.isArray(payload.files)
      ? payload.files.map((entry) => String(entry))
      : undefined,
  };
}

function parseOutboxItem(filePath: string): TransportOutboxItem | null {
  const payload = readJsonFile(filePath);
  if (!isObject(payload)) {
    return null;
  }

  const kind = payload.kind;
  if (kind !== "message" && kind !== "question" && kind !== "result") {
    return null;
  }

  const base = {
    version: Number(payload.version ?? 1),
    id: String(payload.id ?? ""),
    kind,
    channelId: String(payload.channelId ?? ""),
    createdAt: String(payload.createdAt ?? ""),
    delivery: isObject(payload.delivery) ? {
      attemptCount: typeof payload.delivery.attemptCount === "number" ? payload.delivery.attemptCount : undefined,
      maxAttempts: typeof payload.delivery.maxAttempts === "number" ? payload.delivery.maxAttempts : undefined,
      nextAttemptAt: typeof payload.delivery.nextAttemptAt === "string" ? payload.delivery.nextAttemptAt : undefined,
    } : undefined,
  } satisfies TransportOutboxItemBase;

  if (!base.id || !base.channelId) {
    return null;
  }

  if (kind === "message") {
    return {
      ...base,
      kind,
      discordPayload: parseDiscordPayload(payload.discordPayload) ?? {},
    };
  }

  if (kind === "result") {
    return {
      ...base,
      kind,
      commandId: typeof payload.commandId === "string" ? payload.commandId : undefined,
      requestId: typeof payload.requestId === "string" ? payload.requestId : undefined,
      ok: typeof payload.ok === "boolean" ? payload.ok : undefined,
      text: typeof payload.text === "string" ? payload.text : undefined,
      data: payload.data,
      discordPayload: parseDiscordPayload(payload.discordPayload),
    };
  }

  const question = payload.question;
  if (!isObject(question) || !Array.isArray(question.options)) {
    return null;
  }

  return {
    ...base,
    kind,
    discordPayload: parseDiscordPayload(payload.discordPayload),
    question: {
      id: String(question.id ?? ""),
      header: String(question.header ?? ""),
      question: String(question.question ?? ""),
      multiSelect: question.multiSelect === true,
      options: question.options
        .filter((entry): entry is Record<string, unknown> => isObject(entry))
        .map((entry) => ({
          label: String(entry.label ?? ""),
          description: String(entry.description ?? ""),
        }))
        .filter((entry) => entry.label.length > 0),
    },
  };
}

function isDue(item: TransportOutboxItem): boolean {
  const nextAttemptAt = item.delivery?.nextAttemptAt;
  if (!nextAttemptAt) return true;
  const timestamp = Date.parse(nextAttemptAt);
  return Number.isNaN(timestamp) || timestamp <= Date.now();
}

function scheduleRetry(item: TransportOutboxItem): TransportOutboxItem {
  const attemptCount = (item.delivery?.attemptCount ?? 0) + 1;
  return {
    ...item,
    delivery: {
      attemptCount,
      maxAttempts: item.delivery?.maxAttempts,
      nextAttemptAt: new Date(Date.now() + RETRY_DELAY_MS).toISOString(),
    },
  };
}

async function runSyncCommand(transport: ResolvedDiscordTransport): Promise<void> {
  if (!transport.syncCommand || transport.syncCommand.length === 0) {
    return;
  }

  const [command, ...args] = transport.syncCommand;
  await new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: transport.projectPath,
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
        reject(new Error(stderr.trim() || stdout.trim() || `Transport sync command exited with code ${code ?? "unknown"}`));
        return;
      }
      resolve();
    });
  });
}

function writeQuestionResponse(transport: ResolvedDiscordTransport, questionId: string, outboxItemId: string, answer: string): void {
  writeJsonFile(
    buildPendingFilePath(transport.inboxPendingDir, randomUUID()),
    {
      version: 1,
      id: randomUUID(),
      kind: "question-response",
      questionId,
      outboxItemId,
      answer,
      answers: [answer],
      createdAt: new Date().toISOString(),
    },
  );
}

function formatResultData(data: unknown): string | null {
  if (data === undefined) {
    return null;
  }

  try {
    const json = JSON.stringify(data, null, 2);
    if (!json) {
      return null;
    }

    if (json.length <= 1500) {
      return `\n\`\`\`json\n${json}\n\`\`\``;
    }

    return `\n\`\`\`json\n${json.slice(0, 1490)}...\n\`\`\``;
  } catch {
    return null;
  }
}

function buildResultMessage(item: TransportOutboxResult): TransportDiscordPayload {
  if (item.discordPayload) {
    return item.discordPayload;
  }

  const statusPrefix = item.ok === false ? "Command failed." : undefined;
  const text = item.text?.trim();
  const dataBlock = formatResultData(item.data);
  const content = [statusPrefix, text].filter(Boolean).join("\n").trim()
    || (item.commandId ? `Command completed: \`${item.commandId}\`` : "Command completed.");

  return {
    content: `${content}${dataBlock ?? ""}`,
  };
}

export function resolveDiscordTransport(projectPath: string): ResolvedDiscordTransport | null {
  const contractPath = path.join(projectPath, CONTRACT_PATH);
  if (!fs.existsSync(contractPath)) {
    return null;
  }

  const payload = readJsonFile(contractPath);
  if (!isObject(payload) || Number(payload.version) !== 1) {
    return null;
  }

  const rootDir = path.resolve(projectPath, typeof payload.rootDir === "string" && payload.rootDir.trim() ? payload.rootDir : DEFAULT_ROOT);
  const inboxDirName = typeof payload.inboxDir === "string" && payload.inboxDir.trim() ? payload.inboxDir : DEFAULT_INBOX;
  const outboxDirName = typeof payload.outboxDir === "string" && payload.outboxDir.trim() ? payload.outboxDir : DEFAULT_OUTBOX;
  const inboxDir = path.resolve(rootDir, inboxDirName);
  const outboxDir = path.resolve(rootDir, outboxDirName);

  return {
    projectPath,
    contractPath,
    rootDir,
    inboxPendingDir: path.join(inboxDir, "pending"),
    outboxPendingDir: path.join(outboxDir, "pending"),
    outboxProcessingDir: path.join(outboxDir, "processing"),
    outboxSentDir: path.join(outboxDir, "sent"),
    syncCommand: normalizeCommand(payload.syncCommand as string[] | string | undefined),
  };
}

export function enqueueDiscordUserMessage(projectPath: string, input: TransportUserMessageInput): boolean {
  const transport = resolveDiscordTransport(projectPath);
  if (!transport) {
    return false;
  }

  ensureTransportDirectories(transport);
  writeJsonFile(
    buildPendingFilePath(transport.inboxPendingDir, randomUUID()),
    {
      version: 1,
      id: randomUUID(),
      kind: "user-message",
      channelId: input.channelId,
      guildId: input.guildId,
      userId: input.userId,
      content: input.content,
      renderedPrompt: input.renderedPrompt,
      attachments: input.attachments,
      createdAt: new Date().toISOString(),
    },
  );
  discordProjectTransport.requestImmediatePoll();
  return true;
}

export function enqueueDiscordCommand(projectPath: string, input: TransportCommandInput): boolean {
  const transport = resolveDiscordTransport(projectPath);
  if (!transport) {
    return false;
  }

  ensureTransportDirectories(transport);
  writeJsonFile(
    buildPendingFilePath(transport.inboxPendingDir, randomUUID()),
    {
      version: 1,
      id: randomUUID(),
      kind: "command",
      commandId: input.commandId,
      channelId: input.channelId,
      guildId: input.guildId,
      userId: input.userId,
      args: input.args,
      attachments: input.attachments ?? [],
      createdAt: new Date().toISOString(),
    },
  );
  discordProjectTransport.requestImmediatePoll();
  return true;
}

export class DiscordProjectTransport {
  private timer: NodeJS.Timeout | null = null;
  private client: Client | null = null;
  private immediatePollTimer: NodeJS.Timeout | null = null;
  private running = false;
  private pendingQuestions = new Map<string, PendingRuntimeQuestion>();
  private pendingCustomInput = new Map<string, { requestId: string; questionId: string }>();

  start(client: Client): void {
    this.client = client;
    if (this.timer) {
      return;
    }

    this.timer = setInterval(() => {
      void this.pollOnce(client);
    }, POLL_INTERVAL_MS);
    this.timer.unref?.();
    void this.pollOnce(client);
  }

  stop(): void {
    this.client = null;
    if (!this.timer) {
      if (this.immediatePollTimer) {
        clearTimeout(this.immediatePollTimer);
        this.immediatePollTimer = null;
      }
      return;
    }
    clearInterval(this.timer);
    this.timer = null;
    if (this.immediatePollTimer) {
      clearTimeout(this.immediatePollTimer);
      this.immediatePollTimer = null;
    }
  }

  requestImmediatePoll(): void {
    if (!this.client || this.immediatePollTimer) {
      return;
    }

    this.immediatePollTimer = setTimeout(() => {
      this.immediatePollTimer = null;
      if (this.client) {
        void this.pollOnce(this.client);
      }
    }, 150);
    this.immediatePollTimer.unref?.();
  }

  hasPendingCustomInput(channelId: string): boolean {
    return this.pendingCustomInput.has(channelId);
  }

  enableCustomInput(requestId: string, channelId: string): boolean {
    const pending = this.pendingQuestions.get(requestId);
    if (!pending) {
      return false;
    }
    this.pendingCustomInput.set(channelId, { requestId, questionId: pending.questionId });
    return true;
  }

  resolveCustomInput(channelId: string, answer: string): boolean {
    const pending = this.pendingCustomInput.get(channelId);
    if (!pending) {
      return false;
    }

    this.pendingCustomInput.delete(channelId);
    return this.resolveQuestion(pending.requestId, answer);
  }

  resolveQuestion(requestId: string, answer: string): boolean {
    const pending = this.pendingQuestions.get(requestId);
    if (!pending) {
      return false;
    }

    writeQuestionResponse(pending.transport, pending.questionId, pending.outboxItemId, answer);
    this.pendingQuestions.delete(requestId);
    this.pendingCustomInput.delete(pending.channelId);
    this.requestImmediatePoll();
    return true;
  }

  async pollOnce(client: Client, projects = getAllProjects("")): Promise<void> {
    if (this.running) {
      return;
    }

    this.running = true;
    try {
      const uniqueProjects = this.uniqueProjects(projects);
      for (const project of uniqueProjects) {
        if (!shouldPollProjectTransport(project.project_path, getEffectiveChannelAgentType(project.channel_id))) {
          continue;
        }

        const transport = resolveDiscordTransport(project.project_path);
        if (!transport) {
          continue;
        }

        ensureTransportDirectories(transport);
        await runSyncCommand(transport).catch((error) => {
          console.error(`Discord transport sync failed for ${project.project_path}:`, error);
        });
        await this.drainOutbox(client, transport);
      }
    } finally {
      this.running = false;
    }
  }

  private uniqueProjects(projects: Project[]): Project[] {
    const seen = new Set<string>();
    const unique: Project[] = [];
    for (const project of projects) {
      const normalized = path.normalize(project.project_path).toLowerCase();
      if (seen.has(normalized)) {
        continue;
      }
      seen.add(normalized);
      unique.push(project);
    }
    return unique;
  }

  private async drainOutbox(client: Client, transport: ResolvedDiscordTransport): Promise<void> {
    const fileNames = fs.existsSync(transport.outboxPendingDir)
      ? fs.readdirSync(transport.outboxPendingDir).filter((entry) => entry.endsWith(".json")).sort()
      : [];

    for (const fileName of fileNames) {
      const pendingPath = path.join(transport.outboxPendingDir, fileName);
      const processingPath = path.join(transport.outboxProcessingDir, fileName);

      try {
        fs.renameSync(pendingPath, processingPath);
      } catch {
        continue;
      }

      const item = parseOutboxItem(processingPath);
      if (!item) {
        fs.renameSync(processingPath, path.join(transport.outboxSentDir, fileName));
        continue;
      }

      if (!isDue(item)) {
        fs.renameSync(processingPath, pendingPath);
        continue;
      }

      try {
        await this.deliverOutboxItem(client, transport, item);
        fs.renameSync(processingPath, path.join(transport.outboxSentDir, fileName));
      } catch (error) {
        console.error(`Discord transport delivery failed for ${transport.projectPath}:`, error);
        writeJsonFile(processingPath, scheduleRetry(item));
        fs.renameSync(processingPath, pendingPath);
      }
    }
  }

  private async deliverOutboxItem(client: Client, transport: ResolvedDiscordTransport, item: TransportOutboxItem): Promise<void> {
    const channel = await client.channels.fetch(item.channelId).catch(() => null);
    if (!channel || !("send" in channel)) {
      throw new Error(`Discord channel ${item.channelId} is unavailable`);
    }

    if (item.kind === "message") {
      await channel.send({
        content: item.discordPayload.content,
        embeds: item.discordPayload.embeds as never,
        files: item.discordPayload.files ?? [],
      });
      return;
    }

    if (item.kind === "result") {
      const payload = buildResultMessage(item);
      await channel.send({
        content: payload.content,
        embeds: payload.embeds as never,
        files: payload.files ?? [],
      });
      return;
    }

    const { embed, components } = createAskUserQuestionEmbed(
      {
        header: item.question.header,
        question: item.question.question,
        options: item.question.options,
        multiSelect: item.question.multiSelect === true,
      },
      item.id,
      0,
      1,
      "runtime-ask",
    );

    this.pendingQuestions.set(item.id, {
      transport,
      channelId: item.channelId,
      outboxItemId: item.id,
      questionId: item.question.id,
    });

    await channel.send({
      content: item.discordPayload?.content,
      embeds: [...(item.discordPayload?.embeds ?? []), embed.toJSON()] as never,
      components,
      files: item.discordPayload?.files ?? [],
    });
  }
}

export const discordProjectTransport = new DiscordProjectTransport();
