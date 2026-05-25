# Codex Discord Setup Guide

Complete setup guide for running `codex-discord` on macOS, Linux, or Windows.

> **[README](README.md)**

This guide covers:

- local Codex login
- Discord bot creation
- `.env` configuration
- background launchers for each OS
- first-run checks and common failure cases

## 1. Prerequisites

You need these on the machine that will run the bot:

- Node.js 20 or newer
- Codex CLI installed locally
- a completed `codex login`
- a Discord server where you can add a bot

Verify the basics:

```bash
node -v
codex --version
codex login status
```

On Windows PowerShell, `codex` may resolve to `codex.ps1`, which can be blocked by execution policy. If that happens, verify the CLI with:

```powershell
codex.cmd --version
codex.cmd login status
```

If `codex login status` does not show a logged-in account, complete login first:

```bash
codex login
```

This project uses your local Codex login session. You do not need to paste an OpenAI API key into `.env`.
If you previously used an API-key-based workflow elsewhere, leave that out here unless you intentionally want `codex login --with-api-key`.

## 2. Install the Project

### Recommended: installer script

```bash
git clone https://github.com/chadingTV/codex-discord.git
cd codex-discord
./install.sh
```

Windows:

```bat
git clone https://github.com/chadingTV/codex-discord.git
cd codex-discord
install.bat
```

The install scripts:

- check Node.js
- install the Codex CLI if missing
- run `npm install`
- build the project
- start the platform launcher when possible

### Manual install

```bash
git clone https://github.com/chadingTV/codex-discord.git
cd codex-discord
npm install
npm run build
```

## 3. Create the Discord Bot

### 3.1 Create an application

1. Open <https://discord.com/developers/applications>
2. Click `New Application`
3. Give it a name like `My Codex Code`

### 3.2 Create a bot user

1. Open the `Bot` tab
2. Create the bot if Discord has not created one automatically
3. Copy the bot token

This becomes:

```env
DISCORD_BOT_TOKEN=...
```

### 3.3 Enable Message Content Intent

In the same `Bot` settings page:

- enable `MESSAGE CONTENT INTENT`
- save changes

Without this, the bot can register slash commands but will not respond to normal chat messages.

### 3.4 Invite the bot to your server

In `OAuth2 -> URL Generator`:

- Scopes:
  - `bot`
  - `applications.commands`
- Bot permissions:
  - `Send Messages`
  - `Embed Links`
  - `Read Message History`
  - `Use Slash Commands`
  - `Attach Files`
  - `Manage Messages` (required for `/purge`)

<p align="center">
  <img src="docs/discord-scopes.png" alt="Discord OAuth2 scopes" width="520">
</p>

<p align="center">
  <img src="docs/discord-bot-permissions.png" alt="Discord bot permissions" width="520">
</p>

Open the generated URL in your browser and invite the bot to your target server.

## 4. Get Discord IDs

Enable Discord Developer Mode first:

- Discord `Settings -> Advanced -> Developer Mode`

Then collect:

- `DISCORD_GUILD_ID`
  - right-click the server name and copy server ID
  - if you want the same bot in multiple servers, use `DISCORD_GUILD_IDS` with comma-separated server IDs
- `ALLOWED_USER_IDS`
  - right-click your user and copy user ID
  - you can provide multiple IDs separated by commas

Example:

```env
DISCORD_GUILD_ID=your_server_id
# or:
# DISCORD_GUILD_IDS=your_server_id
ALLOWED_USER_IDS=your_user_id
```

## 5. Configure `.env`

Create the file:

```bash
cp .env.example .env
```

Fill it in:

```env
DISCORD_BOT_TOKEN=your_bot_token
DISCORD_GUILD_ID=your_server_id
# or: DISCORD_GUILD_IDS=server_id_1,server_id_2
ALLOWED_USER_IDS=your_user_id
BASE_PROJECT_DIR=/Users/you/projects
RATE_LIMIT_PER_MINUTE=10
SHOW_COST=false
```

### Variable reference

| Variable | Meaning |
|---|---|
| `DISCORD_BOT_TOKEN` | Bot token from Discord Developer Portal |
| `DISCORD_GUILD_ID` | Primary Discord server ID |
| `DISCORD_GUILD_IDS` | Optional comma-separated list of server IDs to register slash commands into |
| `ALLOWED_USER_IDS` | Comma-separated list of users allowed to control the bot |
| `BASE_PROJECT_DIR` | Root directory the bot is allowed to register projects under |
| `RATE_LIMIT_PER_MINUTE` | Per-user Discord prompt limit |
| `SHOW_COST` | Controls the result footer; Codex login-based runs do not currently report real turn cost here |

There is no required `OPENAI_API_KEY` variable for this project's normal setup.

### Choosing `BASE_PROJECT_DIR`

Pick a parent folder that contains the projects you want to control.

Examples:

- macOS: `/Users/you/work`
- Linux: `/home/you/projects`
- Windows: `C:\Users\you\projects`

When you later run `/register api-server`, the bot resolves it under that base directory.
Nested paths are supported too, so `/register apps/api-server` can be selected from autocomplete as well.

Quick example:

- `BASE_PROJECT_DIR=/Users/you/projects`
- `/register api-server`
- resolved path: `/Users/you/projects/api-server`

## 6. Start the Bot

### macOS

```bash
./mac-start.sh
```

Useful commands:

```bash
./mac-start.sh --status
./mac-start.sh --stop
./mac-start.sh --fg
tail -f bot.log
```

Behavior:

- background bot via `launchd`
- native menu bar companion app
- foreground mode for debugging

First macOS run may require:

- Xcode Command Line Tools
- accepted Xcode license for compiling the Swift menu bar app

### Linux

```bash
./linux-start.sh
```

Useful commands:

```bash
./linux-start.sh --status
./linux-start.sh --stop
./linux-start.sh --fg
tail -f bot.log
```

Behavior:

- `systemd --user` service for the bot
- tray app if a desktop session is available
- tray menu can open a separate control panel with status, usage, workspace registry checks, and bot actions
- headless-friendly if no GUI is present

### Windows

```bat
win-start.bat
```

Useful commands:

```bat
win-start.bat --status
win-start.bat --stop
win-start.bat --fg
type bot.log
```

Behavior:

- background start script
- tray companion app when available
- foreground mode for debugging
- the tray panel shows bot status, controls, and cached Codex usage
- workspace warning cards in the tray can apply the suggested mode directly or copy the matching Discord fix command
- changing a channel mode from the tray clears the stored Codex thread so the next turn uses the newly selected mode
- the launcher auto-detects a working Codex command on Windows and caches it in `~/.codex/codex-discord-runtime.json`

## 7. First Discord Test

1. Open a channel in the server where the bot was invited.
2. Run:

```text
/register
```

3. Choose a folder under `BASE_PROJECT_DIR`.
   You can pick a nested path like `apps/api-server` as well.
4. Read the `/register` result before doing anything else.
   It separates `Assigned mode`, `Mode fit`, and `Project readiness`, includes the exact `/agent set` or `/agent clear` command when the workspace signals suggest a safer channel mode, and suggests a concrete first Discord message to try.
5. Send a normal message like:

```text
analyze this project
```

If the registered folder is brand-new or nearly empty, use this instead:

```text
inspect this folder and suggest the first setup steps
```

6. Confirm the bot replies and, if needed, shows approval buttons.

Recommended follow-up checks:

- `/status`
- `/agent status` if you want the current mode-fit summary plus a suggested first message again
- `/agent list` if you want the generic-vs-specialized mode explanation in Discord
- `/help`

Optional for specialized workspaces only:

- `/agent set type:<kiwoom|image-to-video|used-market-full|github-ai-review>`
- `/agent clear` if a channel should go back to generic mode later

## 8. How Channel Sessions Work

Discord channels keep their active Codex session in the local SQLite database.
The bot resumes saved thread IDs through the Codex app-server and does not read local `~/.codex` state files directly.

If a stored thread becomes stale or missing, the bot clears that saved thread ID and the next normal message starts a fresh Codex session for the selected agent.

## 9. Attachments and Local Files

When a user uploads files:

- they are saved under `<project>/.codex-uploads/`
- image files are passed to Codex as local image paths
- other allowed files are passed as local file references
- blocked executable types are rejected
- the size limit is 25 MB per file

If you want to clean these up periodically, you should add your own housekeeping policy.

## 10. Operating Model

The safest workflow is:

- one Discord bot instance per machine
- one registered project per Discord channel
- one active Codex turn per channel at a time

While a turn is active:

- the bot shows a stop button
- additional prompts can be queued
- approval prompts can be accepted, denied, or auto-approved for the session

## 11. Troubleshooting

### Bot does not answer normal messages

Check:

- `MESSAGE CONTENT INTENT` is enabled in Discord Developer Portal
- your ID is listed in `ALLOWED_USER_IDS`
- the channel has been registered with `/register`
- the bot process is actually running

### Slash commands do not appear

Check:

- the bot was invited with `applications.commands`
- you are looking in the correct server
- the bot has started successfully

### `codex` works in terminal but bot fails

Check:

- `codex login status`
- on Windows PowerShell, also try `codex.cmd login status`
- the bot is running on the same machine and account that has the Codex login
- the background launcher can find `node`
- you did not set up the project expecting an `.env` API key flow

Windows note:

- PowerShell may pick `codex.ps1` first, while the bot and tray work better with `codex.cmd`
- the Windows launcher caches the detected command in `~/.codex/codex-discord-runtime.json`
- cached usage data is stored in `~/.codex/rate-limits-cache.json`

Foreground mode is the fastest way to debug:

```bash
./mac-start.sh --fg
./linux-start.sh --fg
win-start.bat --fg
```

### The bot stopped responding after working once

Check:

- `bot.log`
- `bot.err.log`
- launcher status command for your platform

If needed, stop and start again.

## 12. Development Checks

```bash
npm run build
npm test
```

Type-check only:

```bash
./node_modules/.bin/tsc --noEmit
```

## 13. Notes for Real-World Use

- Avoid controlling the exact same thread from Discord and VS Code at the same moment.
- Keep your bot token private.
- Restrict `ALLOWED_USER_IDS` aggressively.
- Use a narrow `BASE_PROJECT_DIR`, not your home directory root.
