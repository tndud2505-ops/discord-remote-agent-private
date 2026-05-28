import { beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";

const dbMocks = vi.hoisted(() => ({
  getChannelAgentOverrideType: vi.fn(() => null),
  getEffectiveChannelAgentType: vi.fn(() => null),
  getProject: vi.fn(),
  getWorkspaceProfile: vi.fn(() => ({
    workspace_key: "c:\\projects\\demo",
    project_path: "C:\\Projects\\demo",
    label: "demo",
    default_agent_type: null,
    allowed_agent_types: [],
    created_at: new Date(0).toISOString(),
    updated_at: new Date(0).toISOString(),
  })),
  registerProject: vi.fn(),
}));

const guardMocks = vi.hoisted(() => ({
  validateProjectPath: vi.fn(() => null),
}));

const configMocks = vi.hoisted(() => ({
  getConfig: vi.fn(() => ({
    BASE_PROJECT_DIR: "C:\\Projects",
  })),
}));

const registryMocks = vi.hoisted(() => ({
  assessProjectRegistration: vi.fn(),
}));

vi.mock("../../db/database.js", () => dbMocks);
vi.mock("../../security/guard.js", () => guardMocks);
vi.mock("../../utils/config.js", () => configMocks);
vi.mock("../../desktop/registry.js", () => registryMocks);
vi.mock("./register-paths.js", () => ({
  listProjectAutocompleteChoices: vi.fn(() => []),
}));

import { execute } from "./register.js";

describe("/register", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    dbMocks.getProject.mockReturnValue(null);
    vi.spyOn(fs, "existsSync").mockReturnValue(true);
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: null,
      channelOverrideAgentType: null,
      effectiveAgentType: null,
      availableAgentTypes: [],
      selectedAgentType: null,
      modeAlignment: {
        state: "aligned",
        title: "Aligned: generic mode fits this workspace",
        summary: "Generic mode is the right default for this workspace today.",
      },
      readiness: {
        level: "generic",
        title: "Generic project: usable with zero custom integration",
        summary:
          "This project can still be used from Discord without any project-side Discord integration.",
        signalsSummary: "Signals detected: no specialized runtime files detected; no README.md detected; no stable package scripts detected.",
        nextSteps: [
          "Use /register for the folder, then send normal messages right away for analysis, edits, and ordinary commands.",
        ],
      },
      warnings: [],
      bestMatch: null,
      recommendedAction: null,
      nextAction: "Keep Generic mode and start using the project immediately from Discord.",
      runtimeContractSummary:
        "Best for right now: repo tours, code edits, tests/builds, and ordinary commands. No repo-side runtime contract is required.",
      starterPrompt: "analyze this project and tell me the main entrypoints",
      starterPromptReason: "This is a safe first message for a normal repo with no custom runtime.",
    });
  });

  it("explains assigned mode versus project readiness for generic projects", async () => {
    const interaction = {
      channelId: "channel-1",
      guildId: "guild-1",
      options: {
        getString: vi.fn(() => "demo"),
      },
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    expect(dbMocks.registerProject).toHaveBeenCalledWith("channel-1", "C:\\Projects\\demo", "guild-1");
    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        embeds: [
          expect.objectContaining({
            fields: expect.arrayContaining([
              expect.objectContaining({
                name: "Assigned mode",
                value: expect.stringContaining("Generic"),
              }),
              expect.objectContaining({
                name: "Project readiness",
                value: expect.stringContaining("zero custom integration"),
              }),
              expect.objectContaining({
                name: "Workspace signals",
                value: expect.stringContaining("no specialized runtime files detected"),
              }),
              expect.objectContaining({
                name: "Mode fit",
                value: expect.stringContaining("Aligned: generic mode fits this workspace"),
              }),
              expect.objectContaining({
                name: "How to read this",
                value: expect.stringContaining("`Assigned mode` is the channel behavior"),
              }),
              expect.objectContaining({
                name: "Next step",
                value: expect.stringContaining("Keep Generic mode and start using the project immediately from Discord."),
              }),
              expect.objectContaining({
                name: "Best for right now",
                value: expect.stringContaining("repo tours, code edits, tests/builds"),
              }),
              expect.objectContaining({
                name: "First Discord message to try",
                value: expect.stringContaining("analyze this project and tell me the main entrypoints"),
              }),
            ]),
          }),
        ],
      }),
    );
  });

  it("surfaces a specialized runtime recommendation when workspace signals are detected", async () => {
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: null,
      channelOverrideAgentType: null,
      effectiveAgentType: null,
      availableAgentTypes: ["kiwoom"],
      selectedAgentType: null,
      modeAlignment: {
        state: "optional-upgrade",
        title: "Optional upgrade: kiwoom signals detected",
        summary: "Generic mode is still safe, but switching modes may follow the project-native workflow more consistently.",
      },
      readiness: {
        level: "native-control-plane",
        title: "Project-native control plane detected",
        summary: "This workspace already exposes a dedicated runtime contract.",
        signalsSummary: "Signals detected: Kiwom Auto Trader hints: docs/process/DISCORD_REMOTE_AUTOTRADE_RUNBOOK.md, scripts/discord_autotrade_ops.ps1, platform/api/web_shell_service.py; README.md detected; no stable package scripts detected.",
        nextSteps: ["Use the detected runtime root first: C:\\Projects\\kiwoom"],
      },
      warnings: [
        "This project is still in generic mode, but workspace signals suggest the specialized agent `kiwoom`.",
      ],
      bestMatch: {
        type: "kiwoom",
      },
      recommendedAction: {
        type: "set-agent",
        title: "Use kiwoom",
        summary: "Switch this channel from generic mode to `kiwoom`.",
        agentType: "kiwoom",
        discordCommand: "/agent set type:kiwoom",
      },
      nextAction: "Switch this channel to `kiwoom` mode if Discord should follow the detected project-native runtime.",
      runtimeContractSummary:
        "Best for right now: runtime status checks, safe wrapper commands, logs, and result folders through the project-native workflow. Runtime contract root: C:\\Projects\\kiwoom",
      starterPrompt: "check the runtime status and summarize what this workspace controls",
      starterPromptReason: "This matches a project-native runtime, so start with a status-oriented prompt.",
    });

    const interaction = {
      channelId: "channel-1",
      guildId: "guild-1",
      options: {
        getString: vi.fn(() => "kiwoom"),
      },
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        embeds: [
          expect.objectContaining({
            fields: expect.arrayContaining([
              expect.objectContaining({
                name: "Workspace signal",
                value: expect.stringContaining("Desktop suggestion: switch to `kiwoom`"),
              }),
              expect.objectContaining({
                name: "Workspace signals",
                value: expect.stringContaining("Kiwom Auto Trader hints"),
              }),
              expect.objectContaining({
                name: "Mode fit",
                value: expect.stringContaining("Optional upgrade: kiwoom signals detected"),
              }),
              expect.objectContaining({
                name: "Next step",
                value: expect.stringContaining("Desktop mode suggestion: switch to `kiwoom`"),
              }),
              expect.objectContaining({
                name: "First Discord message to try",
                value: expect.stringContaining("check the runtime status and summarize what this workspace controls"),
              }),
              expect.objectContaining({
                name: "How to read this",
                value: expect.stringContaining("`Native control plane` = the folder already looks opinionated enough"),
              }),
            ]),
          }),
        ],
      }),
    );
  });

  it("shows a bootstrap-style first message for empty workspaces", async () => {
    registryMocks.assessProjectRegistration.mockReturnValue({
      workspaceDefaultAgentType: null,
      channelOverrideAgentType: null,
      effectiveAgentType: null,
      availableAgentTypes: [],
      selectedAgentType: null,
      modeAlignment: {
        state: "aligned",
        title: "Aligned: generic mode fits this workspace",
        summary: "Generic mode is the right default for this workspace today.",
      },
      readiness: {
        level: "generic",
        title: "Generic empty workspace: ready to bootstrap",
        summary: "This folder is brand-new or nearly empty, so Discord can help you set up the first structure safely.",
        signalsSummary: "Signals detected: workspace is brand-new or nearly empty; no specialized runtime files detected; no README.md detected; no stable package scripts detected.",
        nextSteps: [
          "Send a normal Discord message to bootstrap the project, create files, or ask Codex to scaffold the first commands.",
        ],
      },
      warnings: [],
      bestMatch: null,
      recommendedAction: null,
      nextAction: "Keep Generic mode and use Discord to bootstrap the project from this empty workspace.",
      runtimeContractSummary:
        "Best for right now: first-file bootstrap work, repo setup, and early command scaffolding. No repo-side runtime contract is required yet.",
      starterPrompt: "inspect this folder and suggest the first setup steps",
      starterPromptReason: "This folder looks brand-new or nearly empty, so a bootstrap-style first prompt is clearer than asking for entrypoints.",
    });

    const interaction = {
      channelId: "channel-1",
      guildId: "guild-1",
      options: {
        getString: vi.fn(() => "empty-demo"),
      },
      editReply: vi.fn(),
    } as any;

    await execute(interaction);

    expect(interaction.editReply).toHaveBeenCalledWith(
      expect.objectContaining({
        embeds: [
          expect.objectContaining({
            fields: expect.arrayContaining([
              expect.objectContaining({
                name: "Project readiness",
                value: expect.stringContaining("ready to bootstrap"),
              }),
              expect.objectContaining({
                name: "Workspace signals",
                value: expect.stringContaining("brand-new or nearly empty"),
              }),
              expect.objectContaining({
                name: "Next step",
                value: expect.stringContaining("bootstrap the project"),
              }),
              expect.objectContaining({
                name: "First Discord message to try",
                value: expect.stringContaining("inspect this folder and suggest the first setup steps"),
              }),
            ]),
          }),
        ],
      }),
    );
  });
});
