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
    .setTitle("Discord Agent Guide")
    .setColor(0x5865f2)
    .setDescription(
      [
        "1. Use `/register` once to connect this channel to a project.",
        "2. For normal repos, send a normal message right away.",
        "3. Only use `/agent set` when the workspace clearly has its own specialized runtime contract.",
        "4. Progress, tool approvals, and user questions happen inside the active Codex session.",
      ].join("\n"),
    )
    .addFields(
      {
        name: "Main Commands",
        value: [
          "`/register <path>` - link this channel to a project",
          "`/unregister` - unlink this channel from its project",
          "`/agent list` - explain generic mode and the specialized options",
          "`/agent set type:<autocomplete>` - opt into a specialized runtime",
          "`/agent clear` - return this channel to generic mode",
          "`/agent status` - show this channel's assigned mode",
          "`/status` - show all registered channels",
          "`/purge` - clean recent bot messages in this channel",
          "`/stop` - stop the current running Codex turn",
          "`/help` - show this guide",
        ].join("\n"),
      },
      {
        name: "How To Work",
        value: [
          "- Generic mode is the default for normal repos. Use it for code reading, edits, and ordinary commands right after `/register`.",
          "- Specialized modes are opt-in only when the workspace has its own runtime contract.",
          "- If you see wrapper scripts or control-plane docs, use `/agent status` or `/agent list` to confirm the better fit before switching.",
          `- Available roles right now: ${agentTypeSummary}`,
          "- `/agent list` shows the full role descriptions, including any custom agents added from the desktop UI.",
          "- Shortcuts like `kiwoom prepare` should be sent as normal text, not slash commands.",
        ].join("\n"),
      },
    )
    .setFooter({ text: "Tip: normal messages are the primary interface." });

  await interaction.editReply({ embeds: [embed] });
}
