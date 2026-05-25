import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  assessProjectRegistration,
  buildDesktopRegistrySnapshot,
  SUPPORTED_AGENT_SPECS,
  type DesktopRegistryRow,
} from "./registry.js";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function touch(filePath: string, contents = ""): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, contents);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("desktop registry", () => {
  it("exposes the supported agent catalog with runtime hints", () => {
    expect(SUPPORTED_AGENT_SPECS.map((spec) => spec.type)).toEqual([
      "kiwoom",
      "image-to-video",
      "used-market-full",
      "github-ai-review",
      "discord-controller",
      "frontend-ui",
    ]);
    expect(SUPPORTED_AGENT_SPECS.find((spec) => spec.type === "kiwoom")?.entrypointHint)
      .toContain("discord_autotrade_ops.ps1");
    expect(SUPPORTED_AGENT_SPECS.find((spec) => spec.type === "github-ai-review")?.entrypointHint)
      .toContain("node dist/index.js daily");
    expect(SUPPORTED_AGENT_SPECS.find((spec) => spec.type === "discord-controller")?.entrypointHint)
      .toContain("win-start.bat --status");
  });

  it("detects a nested used-market runtime inside a docs workspace wrapper", () => {
    const workspace = makeTempDir("desktop-used-market-");
    const runtimeRoot = path.join(workspace, "used_market_gemini_cli_full_docs");
    touch(path.join(runtimeRoot, "RESULT_CONTRACT.md"));
    touch(path.join(runtimeRoot, "watcher_runtime", "README.md"));
    touch(path.join(runtimeRoot, "MCP", "logic", "index.ts"));

    const assessment = assessProjectRegistration({
      channel_id: "channel-1",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: "used-market-full",
      session_id: null,
      status: "idle",
      last_activity: "2026-05-20 01:00:00",
    });

    expect(assessment.selectedAgent.signalScore).toBeGreaterThan(0);
    expect(assessment.selectedAgent.runtimeRoot).toBe(runtimeRoot);
    expect(assessment.health).toBe("ok");
  });

  it("flags likely mismatches when the selected agent does not match the workspace signals", () => {
    const workspace = makeTempDir("desktop-kiwoom-");
    touch(path.join(workspace, "docs", "process", "DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md"));
    touch(path.join(workspace, "scripts", "discord_autotrade_ops.ps1"));
    touch(path.join(workspace, "platform", "api", "web_shell_service.py"));

    const assessment = assessProjectRegistration({
      channel_id: "channel-2",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: "github-ai-review",
      session_id: "thread-1",
      status: "idle",
      last_activity: "2026-05-20 02:00:00",
    });

    expect(assessment.health).toBe("warning");
    expect(assessment.bestMatch?.type).toBe("kiwoom");
    expect(assessment.warnings.join(" ")).toContain("Selected agent");
    expect(assessment.recommendedAction).toMatchObject({
      type: "set-agent",
      agentType: "kiwoom",
    });
    expect(assessment.readiness.level).toBe("native-control-plane");
  });

  it("builds a summary snapshot with mismatch counts", () => {
    const workspace = makeTempDir("desktop-summary-");
    touch(path.join(workspace, "docs", "process", "DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md"));
    touch(path.join(workspace, "scripts", "discord_autotrade_ops.ps1"));

    const rows: DesktopRegistryRow[] = [
      {
        channel_id: "channel-3",
        guild_id: "guild-1",
        project_path: workspace,
        auto_approve: 1,
        created_at: "2026-05-20 00:00:00",
        agent_type: "github-ai-review",
        session_id: "thread-2",
        status: "idle",
        last_activity: "2026-05-20 03:00:00",
      },
    ];

    const snapshot = buildDesktopRegistrySnapshot(rows);

    expect(snapshot.summary.totalRegistrations).toBe(1);
    expect(snapshot.summary.warningCount).toBe(1);
    expect(snapshot.summary.guidedCount).toBe(1);
    expect(snapshot.registrations[0]?.bestMatch?.type).toBe("kiwoom");
  });

  it("marks plain projects as generic and still usable without custom integration", () => {
    const workspace = makeTempDir("desktop-generic-");
    touch(path.join(workspace, "package.json"), '{"name":"demo"}');
    touch(path.join(workspace, "src", "index.ts"), "export const ok = true;");

    const assessment = assessProjectRegistration({
      channel_id: "channel-4",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: null,
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.readiness.level).toBe("generic");
    expect(assessment.assignedMode.title).toBe("Generic mode");
    expect(assessment.assignedMode.summary).toContain("safest default for ordinary repos");
    expect(assessment.bestFit.title).toBe("Generic workspace fit");
    expect(assessment.modeAlignment).toMatchObject({
      state: "aligned",
      title: "Aligned: generic mode fits this workspace",
    });
    expect(assessment.health).toBe("ok");
    expect(assessment.warnings).toHaveLength(0);
    expect(assessment.recommendedAction).toBeNull();
    expect(assessment.nextAction).toContain("Keep Generic mode");
    expect(assessment.readiness.summary).toContain("without any project-side Discord integration");
    expect(assessment.readiness.signalsSummary).toContain("no specialized runtime files detected");
    expect(assessment.readiness.signalsSummary).toContain("no README.md detected");
    expect(assessment.readiness.nextSteps[0]).toContain("send normal messages right away");
    expect(assessment.runtimeContractSummary).toContain("Best for right now");
    expect(assessment.runtimeContractSummary).toContain("repo tours");
    expect(assessment.runtimeContractSummary).toContain("tests/builds");
    expect(assessment.starterPrompt).toBe("analyze this project and tell me the main entrypoints");
    expect(assessment.starterPromptReason).toContain("safe first message");
  });

  it("suggests a bootstrap-first prompt for newly created empty workspaces", () => {
    const workspace = makeTempDir("desktop-empty-");

    const assessment = assessProjectRegistration({
      channel_id: "channel-empty",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: null,
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.readiness.level).toBe("generic");
    expect(assessment.readiness.title).toContain("empty workspace");
    expect(assessment.readiness.summary).toContain("bootstrap");
    expect(assessment.readiness.signalsSummary).toContain("workspace is brand-new or nearly empty");
    expect(assessment.readiness.nextSteps[0]).toContain("Send a normal Discord message");
    expect(assessment.starterPrompt).toBe("inspect this folder and suggest the first setup steps");
    expect(assessment.starterPromptReason).toContain("brand-new or nearly empty");
    expect(assessment.nextAction).toContain("bootstrap the project");
  });

  it("suggests running tests first when the workspace exposes a package.json test script", () => {
    const workspace = makeTempDir("desktop-node-test-");
    touch(
      path.join(workspace, "package.json"),
      JSON.stringify({
        name: "demo",
        scripts: {
          test: "vitest run",
        },
      }),
    );

    const assessment = assessProjectRegistration({
      channel_id: "channel-4b",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: null,
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.starterPrompt).toBe("run the tests and summarize any failures");
    expect(assessment.starterPromptReason).toContain("package.json");
  });

  it("treats a normal repo with a README as guided even without specialized runtime signals", () => {
    const workspace = makeTempDir("desktop-readme-guided-");
    touch(path.join(workspace, "README.md"), "# Demo\n\nRun `npm test`.");
    touch(path.join(workspace, "src", "index.ts"), "export const ok = true;");

    const assessment = assessProjectRegistration({
      channel_id: "channel-readme-guided",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: null,
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.readiness.level).toBe("guided");
    expect(assessment.readiness.summary).toContain("small amount of local guidance");
    expect(assessment.readiness.signalsSummary).toContain("README.md detected");
    expect(assessment.nextAction).toContain("Keep Generic mode and start using the project now");
    expect(assessment.discordTargetSummary).toContain("README");
    expect(assessment.runtimeContractSummary).toContain("Best for right now");
    expect(assessment.runtimeContractSummary).toContain("read the README");
    expect(assessment.runtimeContractSummary).toContain("stable scripts");
  });

  it("treats ordinary repos with stable package scripts as guided", () => {
    const workspace = makeTempDir("desktop-scripts-guided-");
    touch(
      path.join(workspace, "package.json"),
      JSON.stringify({
        name: "demo",
        scripts: {
          dev: "vite",
          test: "vitest run",
          build: "vite build",
        },
      }),
    );
    touch(path.join(workspace, "src", "index.ts"), "export const ok = true;");

    const assessment = assessProjectRegistration({
      channel_id: "channel-scripts-guided",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: null,
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.readiness.level).toBe("guided");
    expect(assessment.readiness.signalsSummary).toContain("stable package scripts: dev, test, build");
    expect(assessment.readiness.nextSteps.join(" ")).toContain("run/test/build");
    expect(assessment.starterPrompt).toBe("run the tests and summarize any failures");
  });

  it("warns when generic mode hides clear specialized runtime signals", () => {
    const workspace = makeTempDir("desktop-generic-mismatch-");
    touch(path.join(workspace, "docs", "process", "DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md"));
    touch(path.join(workspace, "scripts", "discord_autotrade_ops.ps1"));
    touch(path.join(workspace, "platform", "api", "web_shell_service.py"));

    const assessment = assessProjectRegistration({
      channel_id: "channel-6",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: null,
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.health).toBe("warning");
    expect(assessment.bestMatch?.type).toBe("kiwoom");
    expect(assessment.bestFit.title).toContain("signals detected");
    expect(assessment.bestFit.summary).toContain("`kiwoom`");
    expect(assessment.modeAlignment).toMatchObject({
      state: "optional-upgrade",
    });
    expect(assessment.modeAlignment.title).toContain("kiwoom signals detected");
    expect(assessment.warnings.join(" ")).toContain("generic mode");
    expect(assessment.recommendedAction).toMatchObject({
      type: "set-agent",
      agentType: "kiwoom",
      discordCommand: "/agent set type:kiwoom",
    });
    expect(assessment.nextAction).toContain("Switch this channel to `kiwoom` mode");
    expect(assessment.discordTargetSummary).toContain("standard Codex workspace flow today");
    expect(assessment.discordTargetSummary).toContain("switch to `kiwoom`");
    expect(assessment.runtimeContractSummary).toContain(`Runtime contract root: ${workspace}`);
  });

  it("marks partial signal projects as guided when they have some structure but no full control plane", () => {
    const workspace = makeTempDir("desktop-guided-");
    touch(path.join(workspace, "README.md"), "# demo");
    touch(path.join(workspace, "dist", "index.js"), "console.log('hi');");

    const assessment = assessProjectRegistration({
      channel_id: "channel-5",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: "github-ai-review",
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.readiness.level).toBe("guided");
    expect(assessment.readiness.nextSteps[0]).toContain("start using the project");
    expect(assessment.nextAction).toContain("start using the project");
    expect(assessment.readiness.nextSteps.join(" ")).toContain("README");
  });

  it("keeps generic mode aligned when only partial specialized hints are present", () => {
    const workspace = makeTempDir("desktop-guided-generic-");
    touch(path.join(workspace, "README.md"), "# demo");
    touch(path.join(workspace, "dist", "index.js"), "console.log('hi');");

    const assessment = assessProjectRegistration({
      channel_id: "channel-5b",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: null,
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.readiness.level).toBe("guided");
    expect(assessment.health).toBe("ok");
    expect(assessment.warnings).toHaveLength(0);
    expect(assessment.recommendedAction).toBeNull();
    expect(assessment.modeAlignment).toMatchObject({
      state: "aligned",
      title: "Aligned: generic mode fits this workspace",
    });
    expect(assessment.bestFit.title).toContain("hints detected");
    expect(assessment.bestFit.summary).toContain("not enough evidence");
  });

  it("recommends returning to generic mode when a selected agent has no runtime signals", () => {
    const workspace = makeTempDir("desktop-clear-agent-");
    touch(path.join(workspace, "package.json"), '{"name":"demo"}');

    const assessment = assessProjectRegistration({
      channel_id: "channel-7",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: "github-ai-review",
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.health).toBe("warning");
    expect(assessment.assignedMode.title).toContain("selected");
    expect(assessment.modeAlignment).toMatchObject({
      state: "mismatch",
      title: "Mismatch: selected runtime has no supporting workspace signals",
    });
    expect(assessment.warnings.join(" ")).toContain("has no matching runtime signals");
    expect(assessment.recommendedAction).toMatchObject({
      type: "clear-agent",
      agentType: null,
      discordCommand: "/agent clear",
    });
    expect(assessment.nextAction).toContain("Return this channel to Generic mode");
  });

  it("marks specialized-mode disagreements as mismatches with a stronger-fit summary", () => {
    const workspace = makeTempDir("desktop-switch-agent-");
    touch(path.join(workspace, "docs", "process", "DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md"));
    touch(path.join(workspace, "scripts", "discord_autotrade_ops.ps1"));
    touch(path.join(workspace, "platform", "api", "web_shell_service.py"));

    const assessment = assessProjectRegistration({
      channel_id: "channel-8",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: "github-ai-review",
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.modeAlignment).toMatchObject({
      state: "mismatch",
    });
    expect(assessment.modeAlignment.title).toContain("stronger kiwoom workspace fit");
    expect(assessment.modeAlignment.summary).toContain("strongest workspace signals disagree");
    expect(assessment.readiness.signalsSummary).toContain("Kiwom Auto Trader hints");
  });

  it("reports the active specialized runtime target separately from repo readiness", () => {
    const workspace = makeTempDir("desktop-aligned-native-");
    touch(path.join(workspace, "docs", "process", "DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md"));
    touch(path.join(workspace, "scripts", "discord_autotrade_ops.ps1"));
    touch(path.join(workspace, "platform", "api", "web_shell_service.py"));

    const assessment = assessProjectRegistration({
      channel_id: "channel-9",
      guild_id: "guild-1",
      project_path: workspace,
      auto_approve: 0,
      created_at: "2026-05-20 00:00:00",
      agent_type: "kiwoom",
      session_id: null,
      status: "idle",
      last_activity: null,
    });

    expect(assessment.discordTargetSummary).toContain("Discord will target the selected `kiwoom` runtime");
    expect(assessment.discordTargetSummary).toContain("discord_autotrade_ops.ps1");
    expect(assessment.runtimeContractSummary).toContain(`Runtime contract root: ${workspace}`);
    expect(assessment.runtimeContractSummary).toContain("repo-side structure");
  });
});
