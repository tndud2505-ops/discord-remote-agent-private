import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from "discord.js";
import { randomUUID } from "node:crypto";
import {
  clearChannelAgent,
  getChannelAgent,
  getChannelAgentOverrideType,
  getChannelAgentType,
  getProject,
  getSession,
  getWorkspaceProfileForChannel,
  upsertSession,
} from "../../db/database.js";
import { getAgentProfile } from "../../agents/profiles.js";
import { assessProjectRegistration } from "../../desktop/registry.js";
import { sessionManager } from "../../codex/session-manager.js";

function describeAgentType(agentType: string): string {
  return getAgentProfile(agentType).description;
}

function buildRegistrationAssessment(channelId: string, guildId: string) {
  const project = getProject(channelId);
  if (!project) return null;

  const session = getSession(channelId);
  const channelOverrideAgentType = getChannelAgentOverrideType(channelId);
  const effectiveAgentType = getChannelAgentType(channelId);
  const workspaceProfile = getWorkspaceProfileForChannel(channelId);
  return assessProjectRegistration({
    channel_id: channelId,
    guild_id: guildId,
    project_path: project.project_path,
    auto_approve: project.auto_approve,
    created_at: project.created_at,
    agent_type: effectiveAgentType,
    channel_override_agent_type: channelOverrideAgentType,
    workspace_default_agent_type: workspaceProfile?.default_agent_type ?? null,
    workspace_allowed_agent_types: workspaceProfile?.allowed_agent_types ?? [],
    effective_agent_type: effectiveAgentType,
    session_id: session?.session_id ?? null,
    status: session?.status ?? null,
    last_activity: session?.last_activity ?? null,
  });
}

function describeAssessmentFix(channelId: string, assessment: ReturnType<typeof buildRegistrationAssessment>): string | null {
  if (!assessment || assessment.warnings.length === 0) return null;

  const suggestedAgentType = assessment.recommendedAction?.agentType ?? assessment.bestMatch?.type;
  if (assessment.recommendedAction?.type === "set-agent" && suggestedAgentType) {
    return `Desktop suggestion: if this channel really needs a specialized runtime, switch it to \`${suggestedAgentType}\` from the tray UI.`;
  }

  if (assessment.recommendedAction?.type === "clear-agent") {
    return "Do this now: run `/agent clear` to return this channel to generic mode.";
  }

  return null;
}

function buildAssessmentLines(
  channelId: string,
  assessment: ReturnType<typeof buildRegistrationAssessment>,
): string[] {
  if (!assessment) return [];

  return [
    `Effective mode: **${assessment.assignedMode.title}**`,
    assessment.assignedMode.summary,
    `Project readiness: **${assessment.readiness.title}**`,
    assessment.readiness.summary,
    `Workspace signals: ${assessment.readiness.signalsSummary}`,
    `Mode fit: **${assessment.modeAlignment.title}**`,
    assessment.modeAlignment.summary,
    assessment.runtimeContractSummary,
    `Discord target: ${assessment.discordTargetSummary}`,
    assessment.warnings.length > 0 ? `Workspace warning: ${assessment.warnings[0]}` : null,
    assessment.warnings.length > 0 && assessment.recommendedAction?.summary
      ? `Why this fix helps: ${assessment.recommendedAction.summary}`
      : null,
    `Next action: ${assessment.nextAction}`,
    describeAssessmentFix(channelId, assessment),
  ].filter((line): line is string => Boolean(line));
}

function buildFallbackStarterPrompt(
  assessment: ReturnType<typeof buildRegistrationAssessment>,
): { prompt: string; reason: string } | null {
  if (!assessment) return null;

  if (assessment.readiness.level === "native-control-plane") {
    return {
      prompt: "check the runtime status and summarize what this workspace controls",
      reason:
        "This keeps the first turn anchored to the detected runtime instead of improvising commands against a stateful workspace.",
    };
  }

  if (assessment.readiness.title === "Generic empty workspace: ready to bootstrap") {
    return {
      prompt: "inspect this folder and suggest the first setup steps",
      reason: "This workspace looks empty, so a bootstrap-style first turn is safer than guessing entrypoints.",
    };
  }

  return {
    prompt: "analyze this project and tell me the main entrypoints",
    reason: "This is a safe first message when the channel should stay in generic project mode.",
  };
}

function buildStarterPromptLines(
  assessment: ReturnType<typeof buildRegistrationAssessment>,
): string[] {
  const prompt = assessment?.starterPrompt
    ? {
        prompt: assessment.starterPrompt,
        reason: assessment.starterPromptReason ?? "Use this to start the next Discord turn with less guesswork.",
      }
    : buildFallbackStarterPrompt(assessment);

  if (!prompt) return [];

  return [
    `First Discord message to try: \`${prompt.prompt}\``,
    prompt.reason,
  ];
}

function buildWorkspaceModeLines(
  assessment: ReturnType<typeof buildRegistrationAssessment>,
): string[] {
  if (!assessment) return [];

  const workspaceDefault = assessment.workspaceDefaultAgentType
    ? `\`${assessment.workspaceDefaultAgentType}\``
    : "Generic";
  const channelOverride = assessment.channelOverrideAgentType
    ? `\`${assessment.channelOverrideAgentType}\``
    : "Inherit workspace default";
  return [
    `Workspace default: ${workspaceDefault}`,
    `Channel override: ${channelOverride}`,
    "Use the desktop UI only if this workspace truly needs a specialized runtime.",
  ];
}

export const data = new SlashCommandBuilder()
  .setName("agent")
  .setDescription("Manage which mode this channel should use")
  .addSubcommand((subcommand) =>
    subcommand
      .setName("status")
      .setDescription("Show the current mode for this channel"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("clear")
      .setDescription("Clear this channel override and return to the workspace default"),
  );

export const deferReplyOptions = {
  flags: ["Ephemeral"] as ["Ephemeral"],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const subcommand = interaction.options.getSubcommand();
  const channelId = interaction.channelId;
  const guildId = interaction.guildId ?? "dm";

  if (subcommand === "clear") {
    const previousEffectiveAgentType = getChannelAgentType(channelId);
    const project = getProject(channelId);
    const currentSession = getSession(channelId);
    const previousAgent = getChannelAgent(channelId);
    const hadSpecializedAgent = Boolean(previousAgent);

    clearChannelAgent(channelId);
    const assessment = buildRegistrationAssessment(channelId, guildId);
    const effectiveChanged = previousEffectiveAgentType !== (assessment?.effectiveAgentType ?? null);
    if (hadSpecializedAgent && project && effectiveChanged) {
      upsertSession(currentSession?.id ?? randomUUID(), channelId, null, "idle");
    }
    const workspaceModeLines = buildWorkspaceModeLines(assessment);
    const starterPromptLines = buildStarterPromptLines(assessment);

    const embed = new EmbedBuilder()
      .setTitle("Channel Override Cleared")
      .setColor(0x10b981)
      .setDescription(
        [
          `Channel: <#${channelId}>`,
          project
            ? `Registered project: \`${project.project_path}\``
            : "Registered project: none",
          ...workspaceModeLines,
          ...buildAssessmentLines(channelId, assessment),
          hadSpecializedAgent
            ? effectiveChanged
              ? "Next task will start from a fresh Codex session using the workspace default mode."
              : "The override was cleared, but the effective mode was already the same as the workspace default."
            : "This channel was already inheriting the workspace default.",
          ...starterPromptLines,
          "If this workspace needs a specialized runtime later, switch it from the desktop UI.",
        ].join("\n"),
      );

    await interaction.editReply({ embeds: [embed] });
    return;
  }

  const agent = getChannelAgent(channelId);
  const project = getProject(channelId);
  const effectiveType = getChannelAgentType(channelId) ?? undefined;
  const assessment = buildRegistrationAssessment(channelId, guildId);
  const workspaceModeLines = buildWorkspaceModeLines(assessment);
  const starterPromptLines = buildStarterPromptLines(assessment);

  if (!effectiveType) {
    const embed = new EmbedBuilder()
      .setTitle("Channel Mode")
      .setColor(0xf59e0b)
      .setDescription(
        [
          `Channel: <#${channelId}>`,
          "Channel override: none",
          "Effective mode: **Generic mode**",
          project
            ? `Registered project: \`${project.project_path}\``
            : "Registered project: none",
          ...workspaceModeLines,
          ...buildAssessmentLines(channelId, assessment),
          ...starterPromptLines,
          "You can keep using this workspace without any extra mode if you mainly want normal code reading, edits, ordinary commands, and structured command runs.",
          "Use the desktop UI only when this workspace truly needs a specialized runtime.",
          "If this channel was specialized before and you want to return to generic mode, run `/agent clear`.",
          "Send normal messages for open-ended work, or use `/command` for project-defined structured actions.",
        ].join("\n"),
      );

    await interaction.editReply({ embeds: [embed] });
    return;
  }

  const profile = getAgentProfile(effectiveType);

  const embed = new EmbedBuilder()
    .setTitle("Channel Mode")
    .setColor(0x10b981)
    .setDescription(
      [
        `Channel: <#${channelId}>`,
        `Effective mode: \`${effectiveType}\``,
        `Profile: **${profile.label}**`,
        describeAgentType(effectiveType),
        project
          ? `Registered project: \`${project.project_path}\``
          : "Registered project: none",
        ...workspaceModeLines,
        ...buildAssessmentLines(channelId, assessment),
        ...starterPromptLines,
      ].join("\n"),
    );

  await interaction.editReply({ embeds: [embed] });
}
