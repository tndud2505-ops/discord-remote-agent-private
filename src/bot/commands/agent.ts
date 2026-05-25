import { AutocompleteInteraction, ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from "discord.js";
import { randomUUID } from "node:crypto";
import {
  clearChannelAgent,
  getChannelAgent,
  getChannelAgentOverrideType,
  getChannelAgentType,
  getProject,
  getSession,
  getWorkspaceProfileForChannel,
  upsertChannelAgent,
  upsertSession,
} from "../../db/database.js";
import { getAgentCatalogEntry, listAgentCatalog } from "../../agents/catalog.js";
import { getAgentProfile } from "../../agents/profiles.js";
import type { ChannelAgentType } from "../../db/types.js";
import { assessProjectRegistration } from "../../desktop/registry.js";
import { sessionManager } from "../../codex/session-manager.js";

function describeAgentType(agentType: ChannelAgentType): string {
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

  if (assessment.recommendedAction?.type === "set-agent" && assessment.recommendedAction.agentType) {
    return `Do this now: run \`/agent set type:${assessment.recommendedAction.agentType}\` in <#${channelId}>.`;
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
    assessment.availableAgentTypes.length > 0
      ? `Allowed specialized modes here: ${assessment.availableAgentTypes.map((agentType) => `\`${agentType}\``).join(", ")}`
      : "Allowed specialized modes here: none saved. Keep Generic unless you intentionally add one.",
  ];
}

export const data = new SlashCommandBuilder()
  .setName("agent")
  .setDescription("Manage which mode this channel should use")
  .addSubcommand((subcommand) =>
    subcommand
      .setName("set")
      .setDescription("Override the mode for this channel")
      .addStringOption((option) =>
        option
          .setName("type")
          .setDescription("Which mode this channel should use")
          .setRequired(true)
          .setAutocomplete(true),
      ),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("status")
      .setDescription("Show the current mode for this channel"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("clear")
      .setDescription("Clear this channel override and return to the workspace default"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("list")
      .setDescription("List the available modes for this workspace"),
  );

export const deferReplyOptions = {
  flags: ["Ephemeral"] as ["Ephemeral"],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const subcommand = interaction.options.getSubcommand();
  const channelId = interaction.channelId;
  const guildId = interaction.guildId ?? "dm";

  if (subcommand === "set") {
    const agentType = interaction.options.getString("type", true) as ChannelAgentType;
    const catalogEntry = getAgentCatalogEntry(agentType);
    if (!catalogEntry) {
      await interaction.editReply({
        content: `Unknown agent type: \`${agentType}\`. Use \`/agent list\` to see the available roles.`,
      });
      return;
    }
    const previousEffectiveAgentType = getChannelAgentType(channelId);
    const saved = upsertChannelAgent(channelId, guildId, agentType);
    const project = getProject(channelId);
    const profile = getAgentProfile(saved.agent_type);
    const currentSession = getSession(channelId);
    const assessment = buildRegistrationAssessment(channelId, guildId);
    const agentChanged = previousEffectiveAgentType !== (assessment?.effectiveAgentType ?? null);
    if (agentChanged) {
      if (project) {
        upsertSession(currentSession?.id ?? randomUUID(), channelId, null, "idle");
      }
    }
    const activeNow = sessionManager.isActive(channelId);
    const assessmentLines = buildAssessmentLines(channelId, assessment);
    const workspaceModeLines = buildWorkspaceModeLines(assessment);
    const starterPromptLines = buildStarterPromptLines(assessment);

    const embed = new EmbedBuilder()
      .setTitle("Channel Mode Updated")
      .setColor(0x5865f2)
      .setDescription(
        [
          `Channel: <#${channelId}>`,
          `Channel override: \`${saved.agent_type}\``,
          `Profile: **${catalogEntry.label}**`,
          describeAgentType(saved.agent_type),
          project
            ? `Registered project: \`${project.project_path}\``
            : "Registered project: none",
          ...workspaceModeLines,
          ...assessmentLines,
          ...starterPromptLines,
          "Main usage: send normal messages in this channel to direct the agent.",
          agentChanged
            ? activeNow
              ? "Current running task keeps its existing context. Use `/stop` if you want to switch immediately."
              : "Next task will start from a fresh Codex session for this role."
            : "This channel was already using this role. Existing Codex session continuity is preserved.",
        ].join("\n"),
      );

    await interaction.editReply({ embeds: [embed] });
    return;
  }

  if (subcommand === "list") {
    const assessment = buildRegistrationAssessment(channelId, guildId);
    const visibleTypes = assessment?.availableAgentTypes?.length
      ? new Set(assessment.availableAgentTypes)
      : null;
    const visibleAgents = listAgentCatalog().filter((agent) =>
      visibleTypes
        ? visibleTypes.has(agent.type)
        : false,
    );
    const embed = new EmbedBuilder()
      .setTitle("Available Modes For This Workspace")
      .setColor(0x5865f2)
      .setDescription(
        [
          visibleAgents.length > 0
            ? "Only the specialized modes allowed for this workspace are shown below."
            : "No specialized modes are saved for this workspace yet. This channel will stay in the standard project flow unless you add one from the desktop UI.",
          "",
          ...visibleAgents.map((agent) => `\`${agent.type}\`  **${agent.label}**\n${agent.description}`),
          "",
          assessment?.availableAgentTypes?.length
            ? "If you are unsure, keep the workspace default. Use `/agent clear` to return this channel to the standard project flow."
            : "If you are unsure, keep the standard project flow and check `/agent status` after registration for any workspace-specific recommendation.",
        ].join("\n"),
      );

    await interaction.editReply({ embeds: [embed] });
    return;
  }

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
          "Use `/agent set` later only when this one channel needs to differ from the workspace default.",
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
          "You can keep using this workspace without choosing a specialized mode if you mainly want normal code reading, edits, and ordinary commands.",
          `Optional: choose \`/agent set\` when this workspace matches a specialized runtime such as ${listAgentCatalog().map((agent) => agent.type).join(", ")}.`,
          "If this channel was specialized before and you want to return to generic mode, run `/agent clear`.",
          "Send normal messages in this channel to direct the current generic or specialized workflow.",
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

export async function autocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  const focused = interaction.options.getFocused().trim().toLowerCase();
  const assessment = buildRegistrationAssessment(interaction.channelId, interaction.guildId ?? "dm");
  const visibleTypes = assessment?.availableAgentTypes?.length
    ? new Set(assessment.availableAgentTypes)
    : null;
  const options = listAgentCatalog()
    .filter((agent) => visibleTypes ? visibleTypes.has(agent.type) : false)
    .filter((agent) =>
      focused.length === 0 ||
      agent.type.toLowerCase().includes(focused) ||
      agent.label.toLowerCase().includes(focused) ||
      agent.description.toLowerCase().includes(focused),
    )
    .slice(0, 25)
    .map((agent) => ({
      name: `${agent.label} (${agent.type})`.slice(0, 100),
      value: agent.type,
    }));

  await interaction.respond(options);
}
