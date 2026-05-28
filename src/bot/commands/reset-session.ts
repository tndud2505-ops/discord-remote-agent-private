import { ChatInputCommandInteraction, SlashCommandBuilder } from "discord.js";
import { clearSession, getProject } from "../../db/database.js";
import { sessionManager } from "../../codex/session-manager.js";

export const data = new SlashCommandBuilder()
  .setName("reset-session")
  .setDescription("Clear the stored Codex session so the next Discord message starts fresh");

export const deferReplyOptions = {
  flags: ["Ephemeral"] as ["Ephemeral"],
};

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const project = getProject(interaction.channelId);
  if (!project) {
    await interaction.editReply({
      content: "No project is registered for this channel yet. Use `/register` first.",
    });
    return;
  }

  clearSession(interaction.channelId);
  const stillRunning = sessionManager.isActive(interaction.channelId);

  await interaction.editReply({
    content: stillRunning
      ? "Stored session cleared. The current running task keeps going, but the next Discord message will start a fresh session."
      : "Stored session cleared. Next Discord message will start a fresh session for this channel.",
  });
}
