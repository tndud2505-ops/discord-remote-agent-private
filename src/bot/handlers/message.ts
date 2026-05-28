import { Message, TextChannel, Attachment, ActionRowBuilder, ButtonBuilder, ButtonStyle } from "discord.js";
import { getChannelAgentType, getProject } from "../../db/database.js";
import { getAgentProfile } from "../../agents/profiles.js";
import { isAllowedUser, checkRateLimit } from "../../security/guard.js";
import { sessionManager } from "../../codex/session-manager.js";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { L } from "../../utils/i18n.js";
import { loadProjectCommandsManifest, parseProjectCommandArgs } from "../../project-contracts/commands-manifest.js";
import { discordProjectTransport, enqueueDiscordCommand, enqueueDiscordUserMessage } from "../../project-contracts/discord-transport.js";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp"]);
const BLOCKED_EXTENSIONS = new Set([
  ".exe", ".bat", ".cmd", ".com", ".msi", ".scr", ".pif",
  ".dll", ".sys", ".drv",
  ".vbs", ".vbe", ".wsf", ".wsh",
]);
const MAX_FILE_SIZE = 25 * 1024 * 1024;
const FORCE_CODEX_SESSION_AGENT_TYPES = new Set(["github-ai-review"]);

function shouldUseProjectRuntime(agentType: string | null | undefined): boolean {
  return Boolean(agentType) && !FORCE_CODEX_SESSION_AGENT_TYPES.has(agentType);
}

function parseStructuredCommandMessage(projectPath: string, content: string): (
  | { matched: false }
  | { matched: true; commandId: string; args: Record<string, unknown> }
  | { matched: true; error: string }
) {
  const trimmed = content.trim();
  if (!trimmed.startsWith("!")) {
    return { matched: false };
  }

  const manifest = loadProjectCommandsManifest(projectPath);
  if (!manifest || manifest.commands.length === 0) {
    return { matched: false };
  }

  const body = trimmed.slice(1).trim();
  if (!body) {
    return {
      matched: true,
      error: "Missing command id after `!`. Use `/command list` to see available project commands.",
    };
  }

  const firstSpace = body.search(/\s/);
  const commandId = firstSpace >= 0 ? body.slice(0, firstSpace).trim() : body;
  const rawArgs = firstSpace >= 0 ? body.slice(firstSpace + 1).trim() : "";
  const command = manifest.commands.find((entry) => entry.id === commandId);
  if (!command) {
    return {
      matched: true,
      error: `Unknown project command: \`${commandId}\`. Use \`/command list\` to see available commands.`,
    };
  }

  const parsedArgs = parseProjectCommandArgs(command, rawArgs);
  if (!parsedArgs.ok) {
    return {
      matched: true,
      error: `${parsedArgs.error}\nUse \`/command list\` to check this command's expected inputs.`,
    };
  }

  return {
    matched: true,
    commandId,
    args: parsedArgs.args,
  };
}

async function downloadAttachment(
  attachment: Attachment,
  projectPath: string,
): Promise<{ filePath: string; isImage: boolean } | { skipped: string } | null> {
  const ext = path.extname(attachment.name ?? "").toLowerCase();

  if (BLOCKED_EXTENSIONS.has(ext)) {
    return { skipped: L(`Blocked: \`${attachment.name}\` (dangerous file type)`, `차단됨: \`${attachment.name}\` (위험한 파일 형식)`) };
  }

  if (attachment.size > MAX_FILE_SIZE) {
    const sizeMB = (attachment.size / 1024 / 1024).toFixed(1);
    return { skipped: L(`Skipped: \`${attachment.name}\` (${sizeMB}MB exceeds 25MB limit)`, `건너뜀: \`${attachment.name}\` (${sizeMB}MB, 25MB 제한 초과)`) };
  }

  const uploadDir = path.join(projectPath, ".codex-uploads");
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }

  const fileName = `${Date.now()}-${attachment.name}`;
  const filePath = path.join(uploadDir, fileName);

  try {
    const response = await fetch(attachment.url);
    if (!response.ok || !response.body) {
      return { skipped: L(`Failed to download: \`${attachment.name}\``, `다운로드 실패: \`${attachment.name}\``) };
    }

    const fileStream = fs.createWriteStream(filePath);
    await pipeline(Readable.fromWeb(response.body as never), fileStream);
  } catch (e) {
    console.warn(`[download] Failed to download attachment ${attachment.name}:`, e instanceof Error ? e.message : e);
    return { skipped: L(`Failed to download: \`${attachment.name}\``, `다운로드 실패: \`${attachment.name}\``) };
  }

  return { filePath, isImage: IMAGE_EXTENSIONS.has(ext) };
}

export async function handleMessage(message: Message): Promise<void> {
  if (message.author.bot || !message.guild) return;

  const agentType = getChannelAgentType(message.channelId);
  const project = getProject(message.channelId);
  const agentProfile = agentType ? getAgentProfile(agentType) : null;
  const allowsCodexMessages = Boolean(project) && (agentProfile?.allowsMessageTasks ?? true);

  if (!allowsCodexMessages) {
    return;
  }

  if (!project) return;

  if (!isAllowedUser(message.author.id)) {
    await message.reply(L("You are not authorized to use this bot.", "이 봇을 사용할 권한이 없습니다."));
    return;
  }

  if (!checkRateLimit(message.author.id)) {
    await message.reply(L("Rate limit exceeded. Please wait a moment.", "요청 한도를 초과했습니다. 잠시 후 다시 시도하세요."));
    return;
  }

  if (sessionManager.hasPendingCustomInput(message.channelId)) {
    const text = message.content.trim();
    if (text) {
      sessionManager.resolveCustomInput(message.channelId, text);
      await message.react("✅");
    }
    return;
  }

  if (discordProjectTransport.hasPendingCustomInput(message.channelId)) {
    const text = message.content.trim();
    if (text) {
      discordProjectTransport.resolveCustomInput(message.channelId, text);
      await message.react("✅");
    }
    return;
  }

  let prompt = message.content.trim();
  const imagePaths: string[] = [];
  const filePaths: string[] = [];
  const skippedMessages: string[] = [];

  for (const [, attachment] of message.attachments) {
    const result = await downloadAttachment(attachment, project.project_path);
    if (!result) continue;
    if ("skipped" in result) {
      skippedMessages.push(result.skipped);
      continue;
    }
    if (result.isImage) {
      imagePaths.push(result.filePath);
    } else {
      filePaths.push(result.filePath);
    }
  }

  if (skippedMessages.length > 0) {
    await message.reply(skippedMessages.join("\n"));
  }

  if (imagePaths.length > 0) {
    prompt += `\n\n[Attached images - inspect these local files]\n${imagePaths.join("\n")}`;
  }
  if (filePaths.length > 0) {
    prompt += `\n\n[Attached files - inspect these local files]\n${filePaths.join("\n")}`;
  }

  if (!prompt) return;

  const channel = message.channel as TextChannel;
  const attachments = [
    ...imagePaths.map((filePath) => ({ filePath, kind: "image" as const })),
    ...filePaths.map((filePath) => ({ filePath, kind: "file" as const })),
  ];

  const structuredCommand = parseStructuredCommandMessage(project.project_path, message.content.trim());
  if (structuredCommand.matched) {
    if ("error" in structuredCommand) {
      await message.reply(structuredCommand.error);
      return;
    }

    const queued = enqueueDiscordCommand(project.project_path, {
      channelId: message.channelId,
      guildId: message.guildId ?? "",
      userId: message.author.id,
      commandId: structuredCommand.commandId,
      args: structuredCommand.args,
      attachments,
    });

    if (!queued) {
      await message.reply("This project command is defined, but the Discord transport contract is missing. Add `.codex-discord/discord-transport.json` first.");
      return;
    }

    await message.react("✅");
    return;
  }

  if (shouldUseProjectRuntime(agentType)) {
    const routedToProjectRuntime = await enqueueDiscordUserMessage(project.project_path, {
      channelId: message.channelId,
      guildId: message.guildId ?? "",
      userId: message.author.id,
      content: message.content.trim(),
      renderedPrompt: prompt,
      attachments,
    });
    if (routedToProjectRuntime) {
      return;
    }
  }

  if (sessionManager.isActive(message.channelId)) {
    if (sessionManager.hasQueue(message.channelId)) {
      await message.reply(L("⏳ A message is already waiting to be queued. Please press the button first.", "⏳ 이미 큐 추가 대기 중인 메시지가 있습니다. 버튼을 먼저 눌러주세요."));
      return;
    }
    if (sessionManager.isQueueFull(message.channelId)) {
      await message.reply(L("⏳ Queue is full (max 5). Please wait for the current task to finish.", "⏳ 큐가 가득 찼습니다 (최대 5개). 현재 작업 완료를 기다려주세요."));
      return;
    }

    sessionManager.setPendingQueue(message.channelId, channel, prompt);

    const row = new ActionRowBuilder<ButtonBuilder>().addComponents(
      new ButtonBuilder()
        .setCustomId(`queue-yes:${message.channelId}`)
        .setLabel(L("Add to Queue", "큐에 추가"))
        .setStyle(ButtonStyle.Success)
        .setEmoji("✅"),
      new ButtonBuilder()
        .setCustomId(`queue-no:${message.channelId}`)
        .setLabel(L("Cancel", "취소"))
        .setStyle(ButtonStyle.Secondary)
        .setEmoji("❌"),
    );

    await message.reply({
      content: L("⏳ A previous task is in progress. Process this automatically when done?", "⏳ 이전 작업이 진행 중입니다. 완료 후 자동으로 처리할까요?"),
      components: [row],
    });
    return;
  }

  await sessionManager.sendMessage(channel, prompt);
}
