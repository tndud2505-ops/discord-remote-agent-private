import {
  ChatInputCommandInteraction,
  EmbedBuilder,
  SlashCommandBuilder,
} from "discord.js";
import {
  getAllProjects,
  getChannelAgentType,
  getSession,
  getWorkspaceProfileForChannel,
  getChannelAgentOverrideType,
} from "../../db/database.js";
import { getAgentProfile } from "../../agents/profiles.js";
import { assessProjectRegistration } from "../../desktop/registry.js";

const STATUS_EMOJI: Record<string, string> = {
  online: "Running",
  waiting: "Waiting",
  idle: "Idle",
  offline: "Offline",
};
const DISCORD_FIELD_VALUE_LIMIT = 1024;
const IMPORTANT_STATUS_PREFIXES = [
  "Workspace warning:",
  "Recommended fix:",
  "Fix now:",
  "Mode suggestion:",
  "Optional fix:",
];

function truncateStatusLine(line: string, maxLength: number): string {
  if (line.length <= maxLength) return line;
  if (maxLength <= 3) return line.slice(0, maxLength);
  return `${line.slice(0, maxLength - 3)}...`;
}

function fitDiscordFieldValue(lines: string[]): string {
  const full = lines.join("\n");
  if (full.length <= DISCORD_FIELD_VALUE_LIMIT) return full;

  const importantLines = lines.filter((line) =>
    IMPORTANT_STATUS_PREFIXES.some((prefix) => line.startsWith(prefix)),
  );
  const regularLines = lines.filter((line) =>
    !IMPORTANT_STATUS_PREFIXES.some((prefix) => line.startsWith(prefix)),
  );
  const importantBlock = importantLines.join("\n");
  const importantCost = importantBlock.length > 0 ? importantBlock.length + 1 : 0;
  let remaining = Math.max(0, DISCORD_FIELD_VALUE_LIMIT - importantCost);
  const fittedRegularLines: string[] = [];

  for (const line of regularLines) {
    const separatorCost = fittedRegularLines.length > 0 ? 1 : 0;
    const available = remaining - separatorCost;
    if (available <= 0) break;

    if (line.length <= available) {
      fittedRegularLines.push(line);
      remaining -= separatorCost + line.length;
      continue;
    }

    fittedRegularLines.push(truncateStatusLine(line, available));
    break;
  }

  const fitted = [...fittedRegularLines, ...importantLines].join("\n");
  return truncateStatusLine(fitted, DISCORD_FIELD_VALUE_LIMIT);
}

function buildRecommendedStatusLine(assessment: ReturnType<typeof assessProjectRegistration>): string | null {
  const suggestedAgentType = assessment.recommendedAction?.agentType ?? assessment.bestMatch?.type;

  if (assessment.recommendedAction?.type === "clear-agent" && assessment.recommendedAction.discordCommand) {
    return `Recommended fix: run \`${assessment.recommendedAction.discordCommand}\` in this channel.`;
  }

  if (assessment.recommendedAction?.type === "set-agent" && suggestedAgentType) {
    return `Mode suggestion: switch this workspace to \`${suggestedAgentType}\` from the desktop UI only if it truly needs a specialized runtime.`;
  }

  if (assessment.bestMatch?.type && !assessment.selectedAgentType) {
    return `Optional fix: use the desktop UI if this workspace should follow the specialized \`${assessment.bestMatch.type}\` runtime.`;
  }

  return null;
}

export const data = new SlashCommandBuilder()
  .setName("status")
  .setDescription("Show status of all registered project sessions");

export async function execute(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const guildId = interaction.guildId!;
  const projects = getAllProjects(guildId);

  if (projects.length === 0) {
    await interaction.editReply({
      content: "No projects registered. Use `/register` in a channel first.",
    });
    return;
  }

  const embed = new EmbedBuilder()
    .setTitle("Discord Agent Channels")
    .setColor(0x10b981)
    .setDescription(
      [
        "Generic mode is the default for normal repos.",
        "Generic mode can still handle structured list or JSON answers. Use another mode only when the workspace clearly exposes its own runtime contract.",
      ].join("\n"),
    )
    .setTimestamp();

  for (const project of projects) {
    const session = getSession(project.channel_id);
    const agentType = getChannelAgentType(project.channel_id);
    const workspaceProfile = getWorkspaceProfileForChannel(project.channel_id);
    const agentProfile = agentType ? getAgentProfile(agentType) : null;
    const assessment = assessProjectRegistration({
      channel_id: project.channel_id,
      guild_id: project.guild_id,
      project_path: project.project_path,
      auto_approve: project.auto_approve,
      created_at: project.created_at,
      agent_type: agentType,
      channel_override_agent_type: getChannelAgentOverrideType(project.channel_id),
      workspace_default_agent_type: workspaceProfile?.default_agent_type ?? null,
      workspace_allowed_agent_types: workspaceProfile?.allowed_agent_types ?? [],
      effective_agent_type: agentType,
      session_id: session?.session_id ?? null,
      status: session?.status ?? null,
      last_activity: session?.last_activity ?? null,
    });
    const status = session?.status ?? "offline";
    const statusLabel = STATUS_EMOJI[status] ?? status;
    const lastActivity = session?.last_activity ?? "never";
    const assignedMode = agentProfile
      ? `**${agentProfile.label}** (\`${agentProfile.type}\`)`
      : "**Generic**";
    const workspaceDefaultMode = assessment.workspaceDefaultAgentType
      ? `\`${assessment.workspaceDefaultAgentType}\``
      : "Generic";
    const channelOverrideMode = assessment.channelOverrideAgentType
      ? `\`${assessment.channelOverrideAgentType}\``
      : "Inherit workspace default";
    const statusLines = [
      `Project: \`${project.project_path}\``,
      `Effective mode: ${assignedMode}`,
      `Workspace default: ${workspaceDefaultMode}`,
      `Channel override: ${channelOverrideMode}`,
      `Mode fit: **${assessment.modeAlignment.title}**`,
      assessment.modeAlignment.summary,
      `Project readiness: **${assessment.readiness.title}**`,
      assessment.runtimeContractSummary,
      `Discord target: ${assessment.discordTargetSummary}`,
      `Detected workspace fit: **${assessment.bestFit.title}**`,
      `Next step: ${assessment.nextAction}`,
      `Session: **${status}**`,
      `Auto-approve: ${project.auto_approve ? "On" : "Off"}`,
      `Last activity: ${lastActivity}`,
    ];

    if (!agentProfile) {
      statusLines.splice(
        6,
        0,
        assessment.assignedMode.summary,
      );
    }

    if (assessment.warnings.length > 0) {
      statusLines.push(`Workspace warning: ${assessment.warnings[0]}`);
      const recommendedLine = buildRecommendedStatusLine(assessment);
      if (recommendedLine) {
        statusLines.push(recommendedLine);
      }
    }

    embed.addFields({
      name: `${statusLabel} <#${project.channel_id}>`,
      value: fitDiscordFieldValue(statusLines),
      inline: false,
    });
  }

  await interaction.editReply({ embeds: [embed] });
}
