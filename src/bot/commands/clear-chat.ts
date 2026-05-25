import { SlashCommandBuilder } from "discord.js";
import { deferReplyOptions, execute } from "./purge.js";

export const data = new SlashCommandBuilder()
  .setName("clear-chat")
  .setDescription("Clear recent Discord messages in this channel")
  .addIntegerOption((opt) =>
    opt
      .setName("count")
      .setDescription("How many messages to clear (default 100, max 500)")
      .setMinValue(1)
      .setMaxValue(500),
  )
  .addStringOption((opt) =>
    opt
      .setName("scope")
      .setDescription("Clear only bot messages or all recent messages (default: bot)")
      .addChoices(
        { name: "Bot messages only", value: "bot" },
        { name: "All recent messages", value: "all" },
      ),
  );

export { deferReplyOptions, execute };
