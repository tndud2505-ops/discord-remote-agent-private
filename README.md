<p align="center">
  <img src="docs/icon-rounded.png" alt="Codex Discord Controller" width="120">
</p>

# Codex Discord Controller

Control local Codex workspaces from Discord.
Run Codex on your own machine, keep one Discord channel mapped to one project folder, and continue the same local threads from phone, desktop, or VS Code.

**No manually pasted API key required.** The bot uses your local `codex login` session.

> **[Setup Guide](SETUP.md)**

## What This Project Is

`codex-discord` is a self-hosted Discord bot that sits on the same machine as your local projects and your Codex CLI login.

It gives you a Discord-native control surface for Codex:

- register a Discord channel to a local folder
- send normal messages to start or continue a Codex thread
- approve file edits and command execution from Discord buttons
- stop active turns and queue follow-up prompts while a task is running

## Why Use Discord for Codex?

- Already on your phone: no extra mobile UI to build or maintain
- Push notifications for approvals and task completion
- Channels work well as per-project workspaces
- Discord buttons and select menus cover most control UI needs
- Easy multi-machine setup: one bot per machine, one server for all workspaces

## Key Features

- Uses your logged-in Codex account via `codex login`
- One Discord channel = one local project directory
- Keeps one active Codex session per registered Discord channel
- Discord approval UI for tool calls and file changes
- Interactive user-input questions from Codex surfaced in Discord
- Stop active turns from a button or `/stop`
- Queue follow-up prompts while a task is already running
- Attachment support for images and files
- Upload generated `.mp4`, `.webm`, `.mov`, and `.gif` results back into Discord
- Desktop control panels on Linux and Windows can also show the same cached Codex usage snapshot plus workspace registry mode-alignment guidance
- SQLite-backed project/session mapping
- Allowed-user whitelist, rate limiting, and path validation
- Background launchers for macOS, Linux, and Windows

## How It Works

```text
[Discord]
    |
    v
[discord.js bot]
    |
    v
[Codex session manager]
    |
    +--> Codex app-server protocol
    +--> Discord controller SQLite session IDs
```

- The bot stores channel-to-project mappings in local SQLite.
- When a message arrives, it starts or resumes a Codex thread for that project.
- Assistant output is streamed back into Discord and split safely for long messages and code blocks.

## Requirements

- Node.js 20+
- Codex CLI installed: `@openai/codex`
- Logged in locally with `codex login`
- A Discord bot token
- One or more Discord server IDs and allowed user ID list

## Installation

```bash
git clone https://github.com/chadingTV/codex-discord.git
cd codex-discord

# macOS / Linux
./install.sh

# Windows
install.bat
```

## Setup Guides

If you prefer manual setup or want the full Discord bot creation walkthrough, follow [SETUP.md](SETUP.md).

## Quick Start

1. Log in to Codex on the same machine that will run the bot.

```bash
codex login
codex login status
```

Windows PowerShell note:

- if `codex login status` fails because PowerShell resolves `codex` to `codex.ps1`, run `codex.cmd login status` instead
- the Windows bot and tray auto-detect a working Codex command (`codex.cmd`, `codex.exe`, or `codex`) and cache it in `~/.codex/codex-discord-runtime.json`

2. Create `.env` from `.env.example`.

```bash
cp .env.example .env
```

3. Fill in:

```env
DISCORD_BOT_TOKEN=...
DISCORD_GUILD_ID=...
# or multiple servers:
# DISCORD_GUILD_IDS=your_server_id
ALLOWED_USER_IDS=your_user_id
BASE_PROJECT_DIR=/Users/you/projects
RATE_LIMIT_PER_MINUTE=10
SHOW_COST=false
```

Do not add `OPENAI_API_KEY` to `.env` for normal use. This project uses your local `codex login` session instead.

4. Start the bot.

```bash
# macOS
./mac-start.sh

# Linux
./linux-start.sh

# Windows
win-start.bat
```

## Setup Checklist

Before the first real run, make sure you have done all of these:

1. `codex login` on the same machine that will run the bot
2. created a Discord application and bot
3. enabled `MESSAGE CONTENT INTENT`
4. invited the bot with `bot` and `applications.commands` scopes
5. copied your server ID and allowed user ID
6. filled `.env`
7. started the platform launcher

The full illustrated walkthrough is in [SETUP.md](SETUP.md).

## Panel Preview

A quick look at the Discord control panel and session flow:

For setup screenshots and the full step-by-step install guide, see [SETUP.md](SETUP.md).

## Commands

| Command | What it does |
|---|---|
| `/register <path>` | Link the current channel to a project directory |
| `/unregister` | Remove the channel-to-project mapping |
| `/status` | Show registered project status across the server |
| `/stop` | Interrupt the current Codex turn in this channel |
| `/agent set type:<kiwoom\|image-to-video\|used-market-full\|github-ai-review>` | Select the specialized agent role for this channel when needed |
| `/agent clear` | Return the channel to generic mode and restate a safe first prompt |
| `/agent status` | Show the selected agent role, mode fit, and a low-confusion first prompt |
| `/agent list` | Explain generic mode and list the specialized agent roles |
| `/help` | Show a quick Discord-side usage guide |
| `/purge <count> <scope>` | Bulk-delete recent Discord messages in this channel |

## Typical Workflow

1. In a Discord channel, run `/register`.
2. Pick or type a project folder under `BASE_PROJECT_DIR`.
3. For a normal code project, send a message right away like `analyze this project` or `run the tests`.
   If you just registered a brand-new or empty folder, start with `inspect this folder and suggest the first setup steps` instead.
4. Optional: run `/agent list` if you want a quick reminder that generic mode is the default and specialized modes are only for projects with their own runtime contract.
5. Read the `/register` response:
   it now separates `Assigned mode`, `Mode fit`, and `Project readiness`, shows the exact `/agent set` or `/agent clear` command when the workspace signals suggest a safer mode change, and suggests a concrete first Discord message to try for that workspace.
6. Optional: run `/agent set type:<kiwoom|image-to-video|used-market-full|github-ai-review>` if the workspace matches one of those specialized runtimes.
7. If a channel was specialized earlier but no longer needs that runtime, run `/agent clear` to return it to generic mode.
8. Continue with normal channel messages such as `check Kiwoom status` or `watch this used-market target`.
9. If Codex wants to run a command, edit files, or ask a decision question, respond in Discord.

Cleanup tip:

- use `/stop` if a current turn is stuck or no longer needed
- use `/purge count:<n> scope:bot|all` to clean recent Discord channel messages
- `/purge` requires both you and the bot to have `Manage Messages` in that channel

## Project Path Model

The bot enforces a base directory boundary:

- `BASE_PROJECT_DIR` is the root users are allowed to register under
- `/register my-app` becomes `BASE_PROJECT_DIR/my-app`
- nested paths like `/register apps/api-server` are also supported in autocomplete
- absolute paths are allowed only if they still resolve inside `BASE_PROJECT_DIR`
- if the folder does not exist yet, `/register` can create it

This keeps the Discord UI simple while preventing arbitrary path traversal outside the allowed project root.

## Project Readiness

Projects can be attached at different readiness levels:

- `Generic`: no project-side Discord integration required; Codex can still inspect, edit, and run ordinary commands.
- `Guided`: a small `README` or a clear run/test/build command helps Codex stay consistent.
- `Native control plane`: the project exposes its own safe CLI, scripts, logs, or result folders and Discord should follow that contract.

See [Project Onboarding Levels](docs/PROJECT_ONBOARDING.md) for the full breakdown.

## Attachments

When you attach files in Discord:

- files are downloaded into `<project>/.codex-uploads/`
- images are appended to the prompt as local file paths
- non-image files are also appended as local file references
- blocked executable types are rejected
- files over 25 MB are skipped

When Codex generates media files and mentions their paths in its final response:

- `.mp4`, `.webm`, `.mov`, and `.gif` files inside the registered project are detected automatically
- files up to 25 MB are uploaded back into the Discord channel
- larger files fall back to a message with the local file path

## Codex Session Behavior

This project is built around Codex app-server sessions:

- each Discord channel stores its active Codex thread ID in SQLite
- the bot resumes that thread through the Codex app-server instead of reading `~/.codex` files directly
- if a stored thread can no longer be resumed, the bot clears it and starts fresh on the next message

That keeps Discord usage simple: register the project, then continue with normal messages in the same channel.
If the workspace matches a specialized runtime, select that agent; otherwise generic projects can be used immediately after `/register`.

Practical note:

- light handoff between Discord and VS Code works well
- driving the exact same thread aggressively from both surfaces at once is not recommended

## Security Notes

- No HTTP server is opened by this project
- access is limited to `ALLOWED_USER_IDS`
- rate limiting is enforced per user
- project registration is restricted to `BASE_PROJECT_DIR`
- executable attachments are blocked
- your Discord bot token lives in `.env`; do not share it

## Platform Launchers

### macOS

- `./mac-start.sh` starts the bot in background and launches the menu bar app
- `./mac-start.sh --fg` runs foreground mode for debugging
- `./mac-start.sh --stop` stops the bot
- `./mac-start.sh --status` checks status

### Linux

- `./linux-start.sh` starts the bot via `systemd --user`
- if a desktop session is available, it also starts the tray app
- the tray menu can open a separate Linux control panel for status, usage, workspace registry checks, and bot controls
- `./linux-start.sh --fg` runs foreground mode for debugging

### Windows

- `win-start.bat` starts the bot and tray app
- `win-start.bat --fg` runs foreground mode
- `win-start.bat --stop` stops the bot
- the tray panel can show status, controls, and cached Codex usage
- workspace warning cards in the tray can apply the suggested mode directly or copy the matching Discord fix command
- changing a channel mode from the tray also clears the stored Codex thread so the next turn starts in the newly selected mode
- the Windows launcher reuses the detected Codex command on future runs

## Development

```bash
npm install
npm run build
npm test
npm run dev
```

## Project Structure

```text
codex-discord/
├── src/
│   ├── bot/        # Discord client, commands, handlers
│   ├── codex/      # Codex app-server client and session manager
│   ├── db/         # SQLite project/session mapping
│   ├── security/   # whitelist, rate limit, path validation
│   └── utils/      # config and i18n helpers
├── menubar/        # macOS menu bar app
├── tray/           # Linux/Windows tray apps
├── install.sh
├── install.bat
├── mac-start.sh
├── linux-start.sh
├── win-start.bat
└── SETUP.md
```

## Limitations

- The Discord bot app name is configured in Discord Developer Portal, not in this repo
- Cost display exists as a footer toggle, but Codex login-based runs do not currently expose per-turn billing data here
- For best results, avoid racing the same thread from multiple clients at the same time

## License

MIT. See [LICENSE](LICENSE).
