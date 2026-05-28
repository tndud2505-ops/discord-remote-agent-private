import { ChatInputCommandInteraction, EmbedBuilder, SlashCommandBuilder } from "discord.js";

export const data = new SlashCommandBuilder()
  .setName("help")
  .setDescription("Show the compact user guide for this Discord agent bot");

export const deferReplyOptions = {
  flags: ["Ephemeral"] as ["Ephemeral"],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const embed = new EmbedBuilder()
    .setTitle("Discord Workspace Guide")
    .setColor(0x5865f2)
    .setDescription(
      [
        "1. Use `/register` once to connect this channel to a project.",
        "2. For normal repos, send a normal message right away.",
        "3. Use `/command list` or `/command run` when the project defines structured commands in `.codex-discord/commands.json`.",
        "3a. You can also run a project command in chat with `!command.id key=value`.",
        "4. Use the desktop UI to add or edit project commands without touching controller code.",
        "5. Use `/reset-session` when you want the next Discord message to start fresh.",
        "6. Progress, tool approvals, and user questions still happen inside the active Codex session.",
      ].join("\n"),
    )
    .addFields(
      {
        name: "Main Commands",
        value: [
          "`/register <path>` - link this channel to a project",
          "`/unregister` - unlink this channel from its project",
          "`/command list` - show project-defined structured commands",
          "`/command run` - send a fixed command payload to the project runtime",
          "`/reset-session` - clear only the stored Codex thread for the next message",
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
          "- Generic mode also works for research-style turns. Ask for a ranked list, a table-like summary, or valid JSON when you need structured output.",
          "- Structured project actions belong in `/command`. The controller converts them to fixed `command` JSON internally.",
          "- If you prefer plain chat over slash commands, run a structured project command with `!command.id key=value`.",
          "- The desktop UI is where you define or edit project commands. Other projects only need to read `command` JSON and return `result` JSON.",
          "- Keep free chat Generic-first. Reach for specialized runtime modes only from the desktop UI when a workspace truly needs them.",
          "- Shortcuts like `kiwoom prepare` can stay as normal text unless you deliberately model them as project commands.",
        ].join("\n"),
      },
    )
    .setFooter({ text: "Tip: normal messages stay primary. Structured commands are optional." });

  await interaction.editReply({ embeds: [embed] });
}
