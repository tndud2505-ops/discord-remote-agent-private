import {
  Client,
  Events,
  GatewayIntentBits,
  REST,
  Routes,
  Collection,
  type ChatInputCommandInteraction,
  type Interaction,
} from "discord.js";
import { getConfig } from "../utils/config.js";
import { handleMessage } from "./handlers/message.js";
import { handleButtonInteraction, handleSelectMenuInteraction } from "./handlers/interaction.js";
import { isAllowedUser } from "../security/guard.js";
import { L } from "../utils/i18n.js";
import * as registerCmd from "./commands/register.js";
import * as unregisterCmd from "./commands/unregister.js";
import * as statusCmd from "./commands/status.js";
import * as stopCmd from "./commands/stop.js";
import * as resetSessionCmd from "./commands/reset-session.js";
import * as commandCmd from "./commands/command.js";
import * as helpCmd from "./commands/help.js";
import * as agentCmd from "./commands/agent.js";
import * as clearChatCmd from "./commands/clear-chat.js";
import * as purgeCmd from "./commands/purge.js";
import { discordProjectTransport } from "../project-contracts/discord-transport.js";

const commands = [
  registerCmd,
  unregisterCmd,
  statusCmd,
  stopCmd,
  resetSessionCmd,
  commandCmd,
  helpCmd,
  agentCmd,
  clearChatCmd,
  purgeCmd,
];

export const REGISTERED_COMMAND_NAMES = commands.map((cmd) => cmd.data.name);
const commandMap = new Collection<
  string,
  {
    execute: (interaction: ChatInputCommandInteraction) => Promise<void>;
    deferReplyOptions?: { flags?: ["Ephemeral"] };
  }
>();

for (const cmd of commands) {
  commandMap.set(cmd.data.name, cmd);
}

export async function startBot(): Promise<Client> {
  const config = getConfig();

  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ],
  });

  client.on(Events.ClientReady, async () => {
    console.log(`Bot logged in as ${client.user?.tag}`);
    try {
      const rest = new REST({ version: "10" }).setToken(config.DISCORD_BOT_TOKEN);
      const commandData = commands.map((c) => c.data.toJSON());
      const app = await rest.get(Routes.currentApplication()) as { id: string };
      for (const guildId of config.DISCORD_GUILD_IDS) {
        await rest.put(
          Routes.applicationGuildCommands(app.id, guildId),
          { body: commandData },
        );
        console.log(`Registered ${commandData.length} slash commands for guild ${guildId}`);
      }
    } catch (error) {
      console.error("Failed to register slash commands:", error);
    }
  });

  client.on("interactionCreate", async (interaction: Interaction) => {
    try {
      if (interaction.isAutocomplete()) {
        const command = commandMap.get(interaction.commandName);
        if (command && "autocomplete" in command) {
          await (command as any).autocomplete(interaction);
        }
        return;
      }

      if (interaction.isChatInputCommand()) {
        if (!isAllowedUser(interaction.user.id)) {
          await interaction.reply({
            content: L("You are not authorized to use this bot.", "이 봇을 사용할 권한이 없습니다."),
            flags: ["Ephemeral"],
          });
          return;
        }

        const command = commandMap.get(interaction.commandName);
        if (command) {
          await interaction.deferReply(command.deferReplyOptions);
          await command.execute(interaction);
        }
      } else if (interaction.isButton()) {
        await handleButtonInteraction(interaction);
      } else if (interaction.isStringSelectMenu()) {
        await handleSelectMenuInteraction(interaction);
      }
    } catch (error) {
      console.error("Interaction error:", error);
      const content = L("An error occurred while processing your command.", "명령을 처리하는 중 오류가 발생했습니다.");
      try {
        if (interaction.isRepliable()) {
          if (interaction.replied || interaction.deferred) {
            await interaction.followUp({ content, flags: ["Ephemeral"] });
          } else {
            await interaction.reply({ content, flags: ["Ephemeral"] });
          }
        }
      } catch {
        // ignore
      }
    }
  });

  client.on("messageCreate", async (message) => {
    try {
      await handleMessage(message);
    } catch (error) {
      console.error("messageCreate error:", error);
      try {
        if (message.channel.isSendable()) {
          await message.reply(L("An error occurred while processing your message.", "메시지를 처리하는 중 오류가 발생했습니다."));
        }
      } catch {
        // ignore
      }
    }
  });

  client.on("error", (error) => {
    console.error("Discord client error:", error);
  });
  client.on("warn", (warning) => {
    console.warn("Discord warning:", warning);
  });
  client.on("shardDisconnect", (event, shardId) => {
    console.warn(`Shard ${shardId} disconnected (code ${event.code}). Reconnecting...`);
  });
  client.on("shardReconnecting", (shardId) => {
    console.log(`Shard ${shardId} reconnecting...`);
  });
  client.on("shardResume", (shardId, replayedEvents) => {
    console.log(`Shard ${shardId} resumed (${replayedEvents} events replayed)`);
  });
  client.on("shardError", (error, shardId) => {
    console.error(`Shard ${shardId} error:`, error);
  });

  await loginWithRetry(client, config.DISCORD_BOT_TOKEN);
  discordProjectTransport.start(client);
  return client;
}

async function loginWithRetry(client: Client, token: string): Promise<void> {
  const delays = [5, 10, 15, 30, 30, 30];
  let attempt = 0;

  while (true) {
    try {
      await client.login(token);
      if (attempt > 0) {
        console.log(`Discord login successful after ${attempt} retries`);
      }
      return;
    } catch (error) {
      attempt++;
      const delay = delays[Math.min(attempt - 1, delays.length - 1)];
      console.error(`Discord login attempt ${attempt} failed: ${(error as Error).message}`);
      console.error(`Retrying in ${delay}s...`);
      await new Promise((resolve) => setTimeout(resolve, delay * 1000));
    }
  }
}
