import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonInteraction,
  ButtonStyle,
  StringSelectMenuInteraction,
} from "discord.js";
import { sessionManager } from "../../codex/session-manager.js";
import { discordProjectTransport } from "../../project-contracts/discord-transport.js";
import { isAllowedUser } from "../../security/guard.js";

async function rejectUnauthorized(interaction: ButtonInteraction | StringSelectMenuInteraction): Promise<boolean> {
  if (isAllowedUser(interaction.user.id)) {
    return false;
  }

  await interaction.reply({
    content: "You are not authorized.",
    ephemeral: true,
  });
  return true;
}

export async function handleButtonInteraction(interaction: ButtonInteraction): Promise<void> {
  if (await rejectUnauthorized(interaction)) {
    return;
  }

  const customId = interaction.customId;
  const colonIndex = customId.indexOf(":");
  const action = colonIndex === -1 ? customId : customId.slice(0, colonIndex);
  const requestId = colonIndex === -1 ? "" : customId.slice(colonIndex + 1);

  if (!requestId) {
    await interaction.reply({
      content: "Invalid button interaction.",
      ephemeral: true,
    });
    return;
  }

  if (action === "stop") {
    const stopped = await sessionManager.stopSession(requestId);
    await interaction.update({
      content: "Task has been stopped.",
      components: [],
    });
    if (!stopped) {
      await interaction.followUp({
        content: "No active session.",
        ephemeral: true,
      });
    }
    return;
  }

  if (action === "queue-yes") {
    const confirmed = sessionManager.confirmQueue(requestId);
    if (!confirmed) {
      await interaction.update({
        content: "Queue request has expired.",
        components: [],
      });
      return;
    }

    const queueSize = sessionManager.getQueueSize(requestId);
    await interaction.update({
      content: `Message added to queue (${queueSize}/5). It will be processed after the current task.`,
      components: [],
    });
    return;
  }

  if (action === "queue-no") {
    sessionManager.cancelQueue(requestId);
    await interaction.update({
      content: "Cancelled.",
      components: [],
    });
    return;
  }

  if (action === "ask-opt") {
    const lastColon = requestId.lastIndexOf(":");
    const actualRequestId = requestId.slice(0, lastColon);
    const selectedLabel = "label" in interaction.component
      ? String(interaction.component.label)
      : "Unknown";

    const resolved = sessionManager.resolveQuestion(actualRequestId, selectedLabel);
    if (!resolved) {
      await interaction.reply({ content: "This question has expired.", ephemeral: true });
      return;
    }

    await interaction.update({
      content: `Selected: **${selectedLabel}**`,
      embeds: [],
      components: [],
    });
    return;
  }

  if (action === "runtime-ask-opt") {
    const lastColon = requestId.lastIndexOf(":");
    const actualRequestId = requestId.slice(0, lastColon);
    const selectedLabel = "label" in interaction.component
      ? String(interaction.component.label)
      : "Unknown";

    const resolved = discordProjectTransport.resolveQuestion(actualRequestId, selectedLabel);
    if (!resolved) {
      await interaction.reply({ content: "This question has expired.", ephemeral: true });
      return;
    }

    await interaction.update({
      content: `Selected: **${selectedLabel}**`,
      embeds: [],
      components: [],
    });
    return;
  }

  if (action === "ask-other") {
    sessionManager.enableCustomInput(requestId, interaction.channelId);
    await interaction.update({
      content: "Type your answer as the next message in this channel.",
      embeds: [],
      components: [],
    });
    return;
  }

  if (action === "runtime-ask-other") {
    const enabled = discordProjectTransport.enableCustomInput(requestId, interaction.channelId);
    if (!enabled) {
      await interaction.reply({ content: "This question has expired.", ephemeral: true });
      return;
    }

    await interaction.update({
      content: "Type your answer as the next message in this channel.",
      embeds: [],
      components: [],
    });
    return;
  }

  if (action === "queue-clear") {
    const cleared = sessionManager.clearQueue(requestId);
    await interaction.update({
      embeds: [
        {
          title: "Queue Cleared",
          description: `Cleared ${cleared} queued message(s).`,
          color: 0xff6600,
        },
      ],
      components: [],
    });
    return;
  }

  if (action === "queue-remove") {
    const lastColon = requestId.lastIndexOf(":");
    const channelId = requestId.slice(0, lastColon);
    const index = Number.parseInt(requestId.slice(lastColon + 1), 10);
    const removed = sessionManager.removeFromQueue(channelId, index);

    if (!removed) {
      await interaction.update({
        content: "This item is no longer in the queue.",
        embeds: [],
        components: [],
      });
      return;
    }

    const preview = removed.length > 60 ? `${removed.slice(0, 60)}...` : removed;
    const queue = sessionManager.getQueue(channelId);
    if (queue.length === 0) {
      await interaction.update({
        embeds: [
          {
            title: "Message Removed",
            description: `Removed: ${preview}\n\nQueue is now empty.`,
            color: 0xff6600,
          },
        ],
        components: [],
      });
      return;
    }

    const list = queue
      .map((item: { prompt: string }, idx: number) => {
        const prompt = item.prompt.length > 100 ? `${item.prompt.slice(0, 100)}...` : item.prompt;
        return `**${idx + 1}.** ${prompt}`;
      })
      .join("\n\n");

    const itemButtons = queue.map((_: unknown, idx: number) =>
      new ButtonBuilder()
        .setCustomId(`queue-remove:${channelId}:${idx}`)
        .setLabel(`Remove ${idx + 1}`)
        .setStyle(ButtonStyle.Secondary),
    );
    const clearButton = new ButtonBuilder()
      .setCustomId(`queue-clear:${channelId}`)
      .setLabel("Clear All")
      .setStyle(ButtonStyle.Danger);

    const rows: ActionRowBuilder<ButtonBuilder>[] = [];
    for (const chunk of [...itemButtons.slice(0, 19), clearButton].reduce<ButtonBuilder[][]>((chunks, button, idx) => {
      const chunkIndex = Math.floor(idx / 5);
      chunks[chunkIndex] ??= [];
      chunks[chunkIndex].push(button);
      return chunks;
    }, [])) {
      rows.push(new ActionRowBuilder<ButtonBuilder>().addComponents(...chunk));
    }

    await interaction.update({
      embeds: [
        {
          title: `Message Queue (${queue.length})`,
          description: `~~${preview}~~ removed\n\n${list}`,
          color: 0x5865f2,
        },
      ],
      components: rows,
    });
    return;
  }

  let decision: "approve" | "deny" | "approve-all";
  if (action === "approve") {
    decision = "approve";
  } else if (action === "deny") {
    decision = "deny";
  } else if (action === "approve-all") {
    decision = "approve-all";
  } else {
    return;
  }

  const resolved = sessionManager.resolveApproval(requestId, decision);
  if (!resolved) {
    await interaction.reply({
      content: "This approval request has expired.",
      ephemeral: true,
    });
    return;
  }

  const labels = {
    approve: "Approved",
    deny: "Denied",
    "approve-all": "Auto-approve enabled for this channel",
  } satisfies Record<typeof decision, string>;

  await interaction.update({
    content: labels[decision],
    components: [],
  });
}

export async function handleSelectMenuInteraction(interaction: StringSelectMenuInteraction): Promise<void> {
  if (await rejectUnauthorized(interaction)) {
    return;
  }

  if (interaction.customId.startsWith("runtime-ask-select:")) {
    const askRequestId = interaction.customId.slice("runtime-ask-select:".length);
    const options = (interaction.component as { options?: Array<{ value: string; label: string }> }).options ?? [];
    const selectedLabels = interaction.values.map((value) => {
      const option = options.find((entry) => entry.value === value);
      return option?.label ?? value;
    });
    const answer = selectedLabels.join(", ");

    const resolved = discordProjectTransport.resolveQuestion(askRequestId, answer);
    if (!resolved) {
      await interaction.reply({ content: "This question has expired.", ephemeral: true });
      return;
    }

    await interaction.update({
      content: `Selected: **${answer}**`,
      embeds: [],
      components: [],
    });
    return;
  }

  if (!interaction.customId.startsWith("ask-select:")) {
    return;
  }

  const askRequestId = interaction.customId.slice("ask-select:".length);
  const options = (interaction.component as { options?: Array<{ value: string; label: string }> }).options ?? [];
  const selectedLabels = interaction.values.map((value) => {
    const option = options.find((entry) => entry.value === value);
    return option?.label ?? value;
  });
  const answer = selectedLabels.join(", ");

  const resolved = sessionManager.resolveQuestion(askRequestId, answer);
  if (!resolved) {
    await interaction.reply({ content: "This question has expired.", ephemeral: true });
    return;
  }

  await interaction.update({
    content: `Selected: **${answer}**`,
    embeds: [],
    components: [],
  });
}
