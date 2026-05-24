# Project Onboarding Levels

This controller can attach a Discord channel to almost any local project folder.
The project does not need to embed Discord-specific code to become usable.

In the desktop registry, keep these two ideas separate:

- `Assigned mode`: whether the channel is still generic or has a specialized agent selected.
- `Project readiness`: how much project-native structure the workspace exposes today.

`Project readiness` is not a blocker. A Level 1 generic repo is still ready to use from Discord immediately after `/register`.

## Level 1: Generic

Use this when the project is just a normal code folder.

What works already:

- Codex can open the folder and inspect files.
- Codex can answer questions about the codebase.
- Codex can edit code and run ordinary commands.
- Discord can keep one continuing Codex thread for that project.

What the project team needs:

- nothing beyond the folder itself
- `/register` in Discord
- if the folder is brand-new or empty, start with a bootstrap-style message such as `inspect this folder and suggest the first setup steps`
- optional `/agent set` later only if the workspace grows a real project-specific runtime

Best for:

- small apps
- scripts
- one-off experiments
- repos where the main need is "read, explain, edit, run tests"

## Level 2: Guided

Use this when the project is usable already but has a few recurring commands or output locations.

Helpful additions:

- a short `README.md`
- one obvious run command
- one obvious test command
- one obvious build command
- a stable logs or results directory

Why it helps:

- Codex guesses less
- Discord turns become more repeatable
- handoffs between sessions stay cleaner

## Level 3: Native Control Plane

Use this when the project has risky, stateful, long-running, or operational workflows.

Typical examples:

- trading
- browser-heavy automation
- watcher pipelines
- scheduled collectors
- multi-step production flows

Helpful additions:

- a project-native script or CLI entrypoint
- a runbook that maps natural language tasks to safe commands
- named result folders
- named state folders
- explicit "do not run this directly" safety rules

Why it helps:

- Codex follows the project contract instead of improvising
- long-running flows become observable
- risky actions can be routed through safer wrappers

## Practical Rule

If the project only needs code reading, editing, and normal shell commands, it can usually work at Level 1 with no custom integration.

If the project has a fragile runtime, hidden state, paid actions, or real-world side effects, it should move toward Level 2 or Level 3.
