import {
  ChatInputCommandInteraction,
  AutocompleteInteraction,
  SlashCommandBuilder,
  PermissionFlagsBits,
} from "discord.js";
import fs from "node:fs";
import path from "node:path";
import {
  getChannelAgentOverrideType,
  getEffectiveChannelAgentType,
  getProject,
  getWorkspaceProfile,
  registerProject,
} from "../../db/database.js";
import { assessProjectRegistration } from "../../desktop/registry.js";
import { validateProjectPath } from "../../security/guard.js";
import { getConfig } from "../../utils/config.js";
import { listProjectAutocompleteChoices } from "./register-paths.js";

function buildModeDecisionGuide(readinessLevel: "generic" | "guided" | "native-control-plane"): string {
  const lines = [
    "`Assigned mode` is the channel behavior. `Project readiness` only describes how much project-side structure already exists.",
    "`Mode fit` says whether the current channel mode already matches the workspace signals or whether Discord should consider a specialized mode.",
    "`Generic` = default and usable now with no custom integration.",
    "`Guided` = still usable now; a README or clear run/test/build commands just reduce guesswork.",
  ];

  if (readinessLevel === "native-control-plane") {
    lines.push("`Native control plane` = the folder already looks opinionated enough that the desktop UI may be worth using for a project-specific runtime.");
  } else {
    lines.push("`Native control plane` = only switch from the desktop UI when the project truly has its own runtime contract or control-plane workflow.");
  }

  return lines.join("\n");
}

export const data = new SlashCommandBuilder()
  .setName("register")
  .setDescription("Register this channel to a project directory")
  .addStringOption((opt) =>
    opt
      .setName("path")
      .setDescription(`Project folder name (${getConfig().BASE_PROJECT_DIR})`)
      .setRequired(true)
      .setAutocomplete(true),
  )
  .setDefaultMemberPermissions(PermissionFlagsBits.Administrator);

export async function execute(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  const input = interaction.options.getString("path", true);
  const config = getConfig();
  const projectPath = path.isAbsolute(input)
    ? input
    : path.join(config.BASE_PROJECT_DIR, input);
  const channelId = interaction.channelId;
  const guildId = interaction.guildId!;

  const existing = getProject(channelId);
  if (existing) {
    await interaction.editReply({
      content: `This channel is already registered to \`${existing.project_path}\`. Use \`/unregister\` first.`,
    });
    return;
  }

  if (!fs.existsSync(projectPath)) {
    const resolved = path.resolve(projectPath);
    const baseDir = path.resolve(config.BASE_PROJECT_DIR);
    if (!resolved.startsWith(baseDir + path.sep) && resolved !== baseDir) {
      await interaction.editReply({ content: `Invalid path: Path must be within ${baseDir}` });
      return;
    }
    if (projectPath.includes("..")) {
      await interaction.editReply({ content: "Invalid path: Path must not contain '..'" });
      return;
    }
    fs.mkdirSync(projectPath, { recursive: true });
  }

  const error = validateProjectPath(projectPath);
  if (error) {
    await interaction.editReply({ content: `Invalid path: ${error}` });
    return;
  }

  registerProject(channelId, projectPath, guildId);
  const workspaceProfile = getWorkspaceProfile(projectPath);
  const assessment = assessProjectRegistration({
    channel_id: channelId,
    guild_id: guildId,
    project_path: projectPath,
    auto_approve: 0,
    created_at: new Date().toISOString(),
    agent_type: getEffectiveChannelAgentType(channelId),
    channel_override_agent_type: getChannelAgentOverrideType(channelId),
    workspace_default_agent_type: workspaceProfile?.default_agent_type ?? null,
    workspace_allowed_agent_types: workspaceProfile?.allowed_agent_types ?? [],
    effective_agent_type: getEffectiveChannelAgentType(channelId),
    session_id: null,
    status: "idle",
    last_activity: null,
  });

  const fields = [
    {
      name: "Assigned mode",
      value: assessment.selectedAgentType
        ? `\`${assessment.selectedAgentType}\``
        : "Generic. This channel can be used immediately without a specialized runtime.",
      inline: false,
    },
    {
      name: "Mode fit",
      value: `${assessment.modeAlignment.title}\n${assessment.modeAlignment.summary}`,
      inline: false,
    },
    {
      name: "Project readiness",
      value: `${assessment.readiness.title}\n${assessment.readiness.summary}`,
      inline: false,
    },
    {
      name: "Workspace signals",
      value: assessment.readiness.signalsSummary,
      inline: false,
    },
    {
      name: "How to read this",
      value: buildModeDecisionGuide(assessment.readiness.level),
      inline: false,
    },
    {
      name: "Next step",
      value: [
        assessment.nextAction,
        assessment.recommendedAction?.type === "clear-agent" && assessment.recommendedAction.discordCommand
          ? `Discord fix command: \`${assessment.recommendedAction.discordCommand}\``
          : assessment.recommendedAction?.type === "set-agent" && (assessment.recommendedAction.agentType ?? assessment.bestMatch?.type)
            ? `Desktop mode suggestion: switch to \`${assessment.recommendedAction.agentType ?? assessment.bestMatch?.type}\` only if this workspace truly needs its own runtime.`
          : "You can send a normal message in this channel right away to start using the workspace.",
      ].filter((line): line is string => Boolean(line)).join("\n"),
      inline: false,
    },
    {
      name: "Best for right now",
      value: assessment.runtimeContractSummary,
      inline: false,
    },
    {
      name: "First Discord message to try",
      value: assessment.starterPrompt
        ? `\`${assessment.starterPrompt}\`\n${assessment.starterPromptReason ?? "Use this as a low-confusion first prompt."}`
        : "Send a normal message in this channel to start using the workspace.",
      inline: false,
    },
  ];

  if (assessment.warnings.length > 0) {
    const suggestedAgentType = assessment.recommendedAction?.agentType ?? assessment.bestMatch?.type;
    const suggestedCommand = assessment.recommendedAction?.type === "set-agent" && suggestedAgentType
      ? `Desktop suggestion: switch to \`${suggestedAgentType}\` only if this workspace really needs its own runtime.`
      : "Review the current workspace signals before selecting a specialized runtime.";
    fields.push({
      name: "Workspace signal",
      value: `${assessment.warnings[0]}\n${suggestedCommand}`,
      inline: false,
    });
  }

  await interaction.editReply({
    embeds: [
      {
        title: "Project Registered",
        description: `This channel is now linked to:\n\`${projectPath}\``,
        color: 0x00ff00,
        fields,
      },
    ],
  });
}

export async function autocomplete(
  interaction: AutocompleteInteraction,
): Promise<void> {
  const focused = interaction.options.getFocused();
  const config = getConfig();

  try {
    await interaction.respond(listProjectAutocompleteChoices(config.BASE_PROJECT_DIR, focused));
  } catch {
    await interaction.respond([]);
  }
}
