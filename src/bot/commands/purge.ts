import {
  ChatInputCommandInteraction,
  Collection,
  Message,
  PermissionFlagsBits,
  SlashCommandBuilder,
  TextChannel,
} from "discord.js";
import { L } from "../../utils/i18n.js";

const MAX_PURGE_COUNT = 500;
const DEFAULT_PURGE_COUNT = 100;
const MAX_FETCH_BATCH = 100;
const MAX_FETCH_PAGES = 20;
const BULK_DELETE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

type PurgeScope = "bot" | "all";

export const data = new SlashCommandBuilder()
  .setName("purge")
  .setDescription("Delete recent Discord messages in this channel")
  .addIntegerOption((opt) =>
    opt
      .setName("count")
      .setDescription(`How many messages to delete (default ${DEFAULT_PURGE_COUNT}, max ${MAX_PURGE_COUNT})`)
      .setMinValue(1)
      .setMaxValue(MAX_PURGE_COUNT),
  )
  .addStringOption((opt) =>
    opt
      .setName("scope")
      .setDescription("Delete only bot messages or all recent messages (default: bot)")
      .addChoices(
        { name: "Bot messages only", value: "bot" },
        { name: "All recent messages", value: "all" },
      ),
  );

export const deferReplyOptions = {
  flags: ["Ephemeral"] as ["Ephemeral"],
};

function isRecentEnough(message: Message): boolean {
  return Date.now() - message.createdTimestamp < BULK_DELETE_MAX_AGE_MS;
}

function matchesScope(message: Message, scope: PurgeScope): boolean {
  if (scope === "all") return true;
  return message.author.bot;
}

function chunkMessages(messages: Message[], size: number): Message[][] {
  const chunks: Message[][] = [];
  for (let index = 0; index < messages.length; index += size) {
    chunks.push(messages.slice(index, index + size));
  }
  return chunks;
}

export async function execute(interaction: ChatInputCommandInteraction): Promise<void> {
  const count = interaction.options.getInteger("count") ?? DEFAULT_PURGE_COUNT;
  const scope = (interaction.options.getString("scope") ?? "bot") as PurgeScope;
  const channel = interaction.channel;
  const commandLabel = `/${interaction.commandName}`;

  if (!channel || channel.isDMBased() || !("messages" in channel) || !("bulkDelete" in channel)) {
    await interaction.editReply({
      content: L(`\`${commandLabel}\` works only in server text channels.`, `\`${commandLabel}\` works only in server text channels.`),
    });
    return;
  }

  const textChannel = channel as TextChannel;
  const userPerms = textChannel.permissionsFor(interaction.member as any);
  if (
    !userPerms?.has(PermissionFlagsBits.ManageMessages) &&
    !userPerms?.has(PermissionFlagsBits.Administrator)
  ) {
    await interaction.editReply({
      content: L(
        `You need the \`Manage Messages\` permission in this channel to use \`${commandLabel}\`.`,
        `You need the \`Manage Messages\` permission in this channel to use \`${commandLabel}\`.`,
      ),
    });
    return;
  }

  const botMember = interaction.guild?.members.me;
  const botPerms = textChannel.permissionsFor(botMember ?? interaction.client.user);
  if (!botPerms?.has(PermissionFlagsBits.ManageMessages)) {
    await interaction.editReply({
      content: L(
        `The bot needs the \`Manage Messages\` permission in this channel before \`${commandLabel}\` can work.`,
        `The bot needs the \`Manage Messages\` permission in this channel before \`${commandLabel}\` can work.`,
      ),
    });
    return;
  }

  const candidates: Message[] = [];
  let scanned = 0;
  let oldMatches = 0;
  let before: string | undefined;

  for (let page = 0; page < MAX_FETCH_PAGES && candidates.length < count; page++) {
    const batch = await textChannel.messages.fetch({
      limit: MAX_FETCH_BATCH,
      ...(before ? { before } : {}),
    });

    if (batch.size === 0) break;

    scanned += batch.size;
    before = batch.last()?.id;

    for (const message of batch.values()) {
      if (!matchesScope(message, scope)) continue;

      if (!isRecentEnough(message)) {
        oldMatches++;
        continue;
      }

      candidates.push(message);
      if (candidates.length >= count) break;
    }

    if (batch.size < MAX_FETCH_BATCH) break;
  }

  if (candidates.length === 0) {
    await interaction.editReply({
      embeds: [
        {
          title: L("Nothing Deleted", "Nothing Deleted"),
          description: [
            `Scope: \`${scope}\``,
            L("No matching recent messages were found.", "No matching recent messages were found."),
            oldMatches > 0
              ? L(
                  `${oldMatches} matching message(s) were older than Discord's bulk-delete window and were skipped.`,
                  `${oldMatches} matching message(s) were older than Discord's bulk-delete window and were skipped.`,
                )
              : null,
          ]
            .filter(Boolean)
            .join("\n"),
          color: 0xf59e0b,
        },
      ],
    });
    return;
  }

  let deleted = 0;
  for (const chunk of chunkMessages(candidates, MAX_FETCH_BATCH)) {
    const chunkIds = new Collection(chunk.map((message) => [message.id, message]));
    const removed = await textChannel.bulkDelete(chunkIds, true);
    deleted += removed.size;
  }

  const requestedLabel =
    scope === "bot"
      ? L(`${count} bot message(s)`, `${count} bot message(s)`)
      : L(`${count} message(s)`, `${count} message(s)`);

  const notes: string[] = [];
  if (deleted < count) {
    notes.push(
      L(
        `Deleted ${deleted}, because only that many matching recent messages were available in the scanned range.`,
        `Deleted ${deleted}, because only that many matching recent messages were available in the scanned range.`,
      ),
    );
  }
  if (oldMatches > 0) {
    notes.push(
      L(
        `${oldMatches} older matching message(s) were skipped because Discord bulk delete does not remove old history in one call.`,
        `${oldMatches} older matching message(s) were skipped because Discord bulk delete does not remove old history in one call.`,
      ),
    );
  }

  await interaction.editReply({
    embeds: [
      {
        title: L("Channel Cleanup Complete", "Channel Cleanup Complete"),
        description: [
          `Requested: **${requestedLabel}**`,
          `Deleted: **${deleted}**`,
          `Scope: \`${scope}\``,
          `Scanned: **${scanned}** recent messages`,
          ...notes,
        ].join("\n"),
        color: 0x10b981,
      },
    ],
  });
}
