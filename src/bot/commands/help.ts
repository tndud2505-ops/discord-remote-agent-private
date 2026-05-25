import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from "discord.js";
import { listAgentCatalog } from "../../agents/catalog.js";

export const data = new SlashCommandBuilder()
  .setName("help")
  .setDescription("Show the compact user guide for this Discord agent bot");

export const deferReplyOptions = {
  flags: ["Ephemeral"] as ["Ephemeral"],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const agentCatalog = listAgentCatalog();
  const agentTypeSummary = agentCatalog.map((agent) => `\`${agent.type}\``).join(", ");

  const embed = new EmbedBuilder()
    .setTitle("Discord Workspace Guide")
    .setColor(0x5865f2)
    .setDescription(
      [
        "1. Use `/register` once to connect this channel to a project.",
        "2. For normal repos, send a normal message right away.",
        "3. Use the desktop UI to save a workspace default mode only when that project really has its own runtime contract.",
        "4. Use `/agent set` only when this one channel should temporarily override the workspace default.",
        "5. Progress, tool approvals, and user questions happen inside the active Codex session.",
      ].join("\n"),
    )
    .addFields(
      {
        name: "Main Commands",
        value: [
          "`/register <path>` - link this channel to a project",
          "`/unregister` - unlink this channel from its project",
          "`/agent list` - show the modes this workspace allows",
          "`/agent set type:<autocomplete>` - override this channel mode only",
          "`/agent clear` - clear the channel override and return to the workspace default",
          "`/agent status` - show the workspace default, channel override, and effective mode",
          "`/status` - show all registered channels",
          "`/clear-chat` - clear recent messages in this channel",
          "`/purge` - clean recent bot messages in this channel",
          "`/stop` - stop the current running Codex turn",
          "`/help` - show this guide",
        ].join("\n"),
      },
      {
        name: "How To Work",
        value: [
          "- Generic mode is the default for normal repos. Use it for code reading, edits, and ordinary commands right after `/register`.",
          "- Save a workspace default mode only when the project has a real runtime contract or control-plane workflow.",
          "- `/agent set` is a channel override, not the global workspace setting.",
          "- Use specialized modes only when this workspace really needs them.",
          "- If you see wrapper scripts or control-plane docs, use `/agent status` or `/agent list` to confirm the better fit before switching.",
          `- Available roles right now: ${agentTypeSummary}`,
          "- `/agent list` filters that full catalog down to what the current workspace actually allows.",
          "- Shortcuts like `kiwoom prepare` should be sent as normal text, not slash commands.",
        ].join("\n"),
      },
    )
    .setFooter({ text: "Tip: normal messages are the primary interface." });

  await interaction.editReply({ embeds: [embed] });
}
