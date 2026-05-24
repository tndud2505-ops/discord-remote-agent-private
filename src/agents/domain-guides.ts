import type { ChannelAgentType } from "../db/types.js";

const KIWOM_RUNTIME_SAFETY = [
  "- Do not run `scripts/run_real_scan.py` from a Discord/Codex turn, even through `Start-Process`, `Start-Job`, schedulers, or other background launchers. That script creates its own KiwoomClient/OpenAPI login path and can hang before the actual scan when the API server or auto-prepare loop already owns the Kiwoom session.",
  "- For scan or candidate refresh requests, first inspect the existing API/server state, scheduler logs, cache timestamps, `/api/scan/results`, and `/api/autotrade/candidates`.",
  "- If a fresh real scan must be triggered and the KIWOM project does not expose a single-runtime API/CLI for it, report that limitation and ask to add or use a project-native scan endpoint/wrapper instead of launching a second KiwoomClient.",
  "- For follow-up status checks, inspect the existing runtime, recent logs, and cache timestamps instead of starting another full scan.",
  "- If a scan appears blocked by Kiwoom GUI, login, security popup, or stale OpenAPI state, stop retrying and ask for the smallest manual intervention needed.",
].join("\n");

const KIWOM_GUIDE = [
  "Project-native control plane:",
  "- Discord/Codex safe ops script: scripts/discord_autotrade_ops.ps1",
  "- Discord remote runbook: docs/process/DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md",
  "- Remote readiness check: scripts/discord_remote_ready_check.ps1",
  "- API bootstrap script: scripts/ensure_api_server.ps1",
  "- HTTP health check: http://127.0.0.1:8000/health",
  "- Workspace signature endpoint: /__workspace_signature",
  "- Account endpoints: /api/account/auth-status, /api/account/overview, /api/account/connect, /api/account/prepare",
  "- Autotrade endpoints: /api/autotrade/status, /api/autotrade/start, /api/autotrade/stop, /api/autotrade/summary",
  "- Scan read endpoints: /api/scan/results, /api/autotrade/candidates",
  "- Core runtime implementation: platform/api/web_shell_service.py",
  "- State files: cache/autotrade_state.json, cache/orders.json, cache/positions.json, cache/watchlist.json",
  "Recommended workflow:",
  "- For Discord-origin Kiwoom requests, prefer scripts/discord_autotrade_ops.ps1 over ad-hoc API calls.",
  "- Map status/ready/why blocked to: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/discord_autotrade_ops.ps1 -Command status",
  "- Map prepare/reconnect/refresh Kiwoom to: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/discord_autotrade_ops.ps1 -Command prepare",
  "- Map safe start/start autotrade to: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/discord_autotrade_ops.ps1 -Command safe-start",
  "- Map stop/stop engine to: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/discord_autotrade_ops.ps1 -Command stop",
  "- Map audit/why bought/why no trades/summarize logs to: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/discord_autotrade_ops.ps1 -Command audit",
  "- Map restart server/open server again to: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/discord_autotrade_ops.ps1 -Command restart-server",
  "- Map doctor/full remote check to: powershell -NoProfile -ExecutionPolicy Bypass -File scripts/discord_autotrade_ops.ps1 -Command doctor",
  "- Never invent force-buy, ignore-readiness, or secret-printing commands.",
  "- If code changes are needed from Discord, patch the repo, restart/check the API, then run status or doctor before reporting done.",
  "- If blocked by Kiwoom GUI, UAC, session expiry, or additional security popup, stop retrying and report the exact manual intervention needed.",
  "Discord long-running task safety:",
  KIWOM_RUNTIME_SAFETY,
].join("\n");

const USED_MARKET_GUIDE = [
  "Project-native control plane:",
  "- Primary CLI entrypoint: dist/MCP/logic/index.js",
  "- Source command router: MCP/logic/index.ts",
  "- Watcher runtime: watcher_runtime/orchestrator/watcher.py",
  "- Watcher docs: watcher_runtime/README.md",
  "- Result contract: RESULT_CONTRACT.md",
  "- Merge/result source of truth: merge/result/<module>/<run-id>/",
  "- Optional read API: web-backend/logic/server.ts",
  "Recommended workflow:",
  "- Prefer the project's CLI, watcher runtime, and merge/result artifacts over one-off scripts.",
  "- Use message tasks to decide which CLI or watcher flow fits best, then summarize the chosen run id and artifacts.",
  "- For long-running collection or watcher flows, monitor state/*.json, results/*.json, and comm/final_message.json and report milestones.",
].join("\n");

const IMAGE_TO_VIDEO_GUIDE = [
  "Project-native control plane:",
  "- Workspace operating guide: AGENT.md and MASTER_WORKFLOW.md",
  "- Skill overview: skills/README.md",
  "- Session scaffolding script: .codex/skills/grok-story-video-guard/scripts/init_story_project.py",
  "- Preflight validation script: .codex/skills/grok-story-video-guard/scripts/preflight_check.py",
  "- Key templates: templates/output_normalized_request_template.md, templates/output_execution_plan_template.md, templates/output_result_log_template.md",
  "- Final review checklist: .codex/skills/grok-final-reviewer/references/final-review-checklist.md",
  "Recommended workflow:",
  "- Treat the project as a file-contract pipeline: docs, prompts, images, videos, preflight reports, and final review artifacts are the state.",
  "- Prefer updating the session workspace and result artifacts over producing chat-only summaries.",
  "- When generation is blocked by sign-in, quotas, or browser-only actions, ask for explicit approval before continuing.",
].join("\n");

const GITHUB_AI_REVIEW_GUIDE = [
  "Project-native control plane:",
  "- Standalone runtime: C:\\DeVelop\\searching_github_issue",
  "- CLI entrypoint after build: dist/index.js",
  "- Main command: node dist/index.js daily --limit 5 --repeat-days 30 --json",
  "- Optional GitHub token: GITHUB_TOKEN",
  "- Review history: state/review-history.json",
  "Recommended workflow:",
  "- Run the runtime only when the user asks for today's GitHub AI-agent review.",
  "- Let the runtime collect, rank, and de-duplicate candidates before writing the review.",
  "- Treat the candidate JSON as authoritative for stars, forks, topics, descriptions, README excerpts, and warnings.",
  "- Keep Discord output concise: why hot, useful for what, and one caution per repository.",
].join("\n");

const DISCORD_CONTROLLER_GUIDE = [
  "Project-native control plane:",
  "- Main entrypoint: src/index.ts",
  "- Discord commands and interaction routing: src/bot/commands and src/bot/handlers",
  "- Desktop registry and assessment: src/desktop/registry.ts and src/desktop/registry-cli.ts",
  "- Windows tray dashboard: tray/CodexBotTray.cs",
  "- Persistence: src/db/database.ts and data.db",
  "Recommended workflow:",
  "- Keep Discord channel, local folder, Assigned mode, and stored Codex thread state as separate concepts.",
  "- When folder or Assigned mode changes, make the next-turn reset/resume effect explicit.",
  "- Verify dashboard changes with focused tray tests, C# compile, and win-start.bat status/UI-only behavior when practical.",
  "- Do not reintroduce Claude SDK dependencies or Claude-specific command paths.",
].join("\n");

const FRONTEND_UI_GUIDE = [
  "Project-native control plane:",
  "- Prefer the project's existing dev server, component patterns, and design system.",
  "- Use rendered checks for layout, resize behavior, clipping, text overlap, and the main user flow.",
  "Recommended workflow:",
  "- Automatically start UI review work with `ui-workflow-orchestrator` when that skill is available.",
  "- Start with the user's concrete task flow, then make controls easier to find and use.",
  "- Use `ui-layout-no-card-overuse` to remove needless buttons, repeated actions, decorative cards, and helper-box clutter.",
  "- Use tabs, action rows, dividers, and compact lists for operational dashboards.",
  "- Use `build-web-apps:frontend-testing-debugging` for browser checks, rendered validation, and proof of the main interaction path after UI changes.",
  "- Avoid decorative card spam; keep framed panels for independent records, dense forms, alerts, and modals.",
  "- If those skills are unavailable in the current session, still apply the same button/card/redundancy review and rendered QA steps manually.",
  "- After code changes, run tests and inspect the rendered UI path that the user will actually click.",
].join("\n");

export function getDomainGuide(agentType: ChannelAgentType | null | undefined): string | null {
  switch (agentType) {
    case "kiwoom":
      return KIWOM_GUIDE;
    case "used-market-full":
      return USED_MARKET_GUIDE;
    case "image-to-video":
      return IMAGE_TO_VIDEO_GUIDE;
    case "github-ai-review":
      return GITHUB_AI_REVIEW_GUIDE;
    case "discord-controller":
      return DISCORD_CONTROLLER_GUIDE;
    case "frontend-ui":
      return FRONTEND_UI_GUIDE;
    default:
      return null;
  }
}

export function getDomainRuntimeSafety(agentType: ChannelAgentType | null | undefined): string | null {
  switch (agentType) {
    case "kiwoom":
      return KIWOM_RUNTIME_SAFETY;
    default:
      return null;
  }
}
