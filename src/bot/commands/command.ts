import {
  AutocompleteInteraction,
  ChatInputCommandInteraction,
  EmbedBuilder,
  SlashCommandBuilder,
} from "discord.js";
import { getProject } from "../../db/database.js";
import {
  formatProjectCommandUsage,
  loadProjectCommandsManifest,
  parseProjectCommandArgs,
} from "../../project-contracts/commands-manifest.js";
import { enqueueDiscordCommand } from "../../project-contracts/discord-transport.js";

export const data = new SlashCommandBuilder()
  .setName("command")
  .setDescription("Run or inspect project-defined structured commands")
  .addSubcommand((subcommand) =>
    subcommand
      .setName("list")
      .setDescription("List the structured commands defined by this project"),
  )
  .addSubcommand((subcommand) =>
    subcommand
      .setName("run")
      .setDescription("Run a structured command from this project's commands.json")
      .addStringOption((option) =>
        option
          .setName("name")
          .setDescription("Command id from .codex-discord/commands.json")
          .setRequired(true)
          .setAutocomplete(true),
      )
      .addStringOption((option) =>
        option
          .setName("args")
          .setDescription("Use key=value pairs or JSON. Example: category=gpu, price=500000")
          .setRequired(false),
      ),
  );

export const deferReplyOptions = {
  flags: ["Ephemeral"] as ["Ephemeral"],
};

function loadChannelManifest(channelId: string) {
  const project = getProject(channelId);
  if (!project) {
    return { project: null, manifest: null };
  }

  return {
    project,
    manifest: loadProjectCommandsManifest(project.project_path),
  };
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const subcommand = interaction.options.getSubcommand();
  const { project, manifest } = loadChannelManifest(interaction.channelId);

  if (!project) {
    await interaction.editReply({
      content: "No project is registered for this channel yet. Use `/register` first.",
    });
    return;
  }

  if (!manifest || manifest.commands.length === 0) {
    await interaction.editReply({
      content: "This project does not define any structured commands yet. Add `.codex-discord/commands.json` from the desktop UI first.",
    });
    return;
  }

  if (subcommand === "list") {
    const embed = new EmbedBuilder()
      .setTitle("Project Commands")
      .setColor(0x5865f2)
      .setDescription(
        manifest.commands
          .map((command) =>
            [
              `\`${command.id}\`  **${command.label}**`,
              command.description ?? "No description.",
              `Usage: ${formatProjectCommandUsage(command)}`,
            ].join("\n"),
          )
          .join("\n\n"),
      );

    await interaction.editReply({ embeds: [embed] });
    return;
  }

  const commandId = interaction.options.getString("name", true);
  const rawArgs = interaction.options.getString("args") ?? "";
  const command = manifest.commands.find((entry) => entry.id === commandId);
  if (!command) {
    await interaction.editReply({
      content: `Unknown project command: \`${commandId}\`. Use \`/command list\` first.`,
    });
    return;
  }

  const parsedArgs = parseProjectCommandArgs(command, rawArgs);
  if (!parsedArgs.ok) {
    await interaction.editReply({
      content: `${parsedArgs.error}\nUsage: ${formatProjectCommandUsage(command)}`,
    });
    return;
  }

  const enqueued = await enqueueDiscordCommand(project.project_path, {
    channelId: interaction.channelId,
    guildId: interaction.guildId ?? "",
    userId: interaction.user.id,
    commandId: command.id,
    args: parsedArgs.args,
    attachments: [],
  });

  if (!enqueued) {
    await interaction.editReply({
      content: "This project has commands.json but no active Discord transport. Add `.codex-discord/discord-transport.json` first.",
    });
    return;
  }

  await interaction.editReply({
    content: `Queued \`${command.id}\` for this project. Results will arrive in Discord when the project writes a result to outbox.`,
  });
}

export async function autocomplete(interaction: AutocompleteInteraction): Promise<void> {
  const focused = interaction.options.getFocused().trim().toLowerCase();
  const { manifest } = loadChannelManifest(interaction.channelId);

  const options = (manifest?.commands ?? [])
    .filter((command) =>
      focused.length === 0
      || command.id.toLowerCase().includes(focused)
      || command.label.toLowerCase().includes(focused)
      || (command.description ?? "").toLowerCase().includes(focused),
    )
    .slice(0, 25)
    .map((command) => ({
      name: `${command.label} (${command.id})`.slice(0, 100),
      value: command.id,
    }));

  await interaction.respond(options);
}
