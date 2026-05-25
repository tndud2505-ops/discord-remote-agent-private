import { describe, it, expect, beforeEach, vi } from "vitest";

// Mock better-sqlite3 to always use :memory:
vi.mock("better-sqlite3", async () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const actual = await vi.importActual("better-sqlite3") as any;
  const RealDatabase = actual.default;
  return {
    default: function MemoryDatabase(_path: string, options?: object) {
      return new RealDatabase(":memory:", options);
    },
  };
});

import {
  clearChannelAgent,
  deleteCustomAgent,
  getChannelAgent,
  getChannelAgentOverrideType,
  getChannelAgentType,
  getEffectiveChannelAgentType,
  getCustomAgent,
  listCustomAgents,
  initDatabase,
  registerProject,
  unregisterProject,
  getProject,
  getAllProjects,
  getWorkspaceProfile,
  getWorkspaceProfileForChannel,
  setAutoApprove,
  upsertChannelAgent,
  upsertCustomAgent,
  upsertWorkspaceProfile,
  upsertSession,
  getSession,
  updateSessionStatus,
} from "./database.js";

describe("database", () => {
  beforeEach(() => {
    initDatabase();
  });

  // ─── Project CRUD ───

  describe("project CRUD", () => {
    it("registerProject + getProject", () => {
      registerProject("ch1", "/path/to/project", "guild1");
      const project = getProject("ch1");
      expect(project).toBeDefined();
      expect(project!.project_path).toBe("/path/to/project");
      expect(project!.guild_id).toBe("guild1");
      expect(project!.auto_approve).toBe(0);
      expect(getWorkspaceProfile("/path/to/project")).toBeDefined();
    });

    it("registerProject with same channelId replaces existing", () => {
      registerProject("ch1", "/old/path", "guild1");
      registerProject("ch1", "/new/path", "guild1");
      const project = getProject("ch1");
      expect(project!.project_path).toBe("/new/path");
    });

    it("registerProject updates the folder without deleting saved session, agent, or auto approve state", () => {
      registerProject("ch1", "/old/path", "guild1");
      setAutoApprove("ch1", true);
      upsertChannelAgent("ch1", "guild1", "kiwoom");
      upsertSession("s1", "ch1", "thread-1", "idle");

      registerProject("ch1", "/new/path", "guild1");

      expect(getProject("ch1")!.project_path).toBe("/new/path");
      expect(getProject("ch1")!.auto_approve).toBe(1);
      expect(getChannelAgentType("ch1")).toBe("kiwoom");
      expect(getSession("ch1")!.session_id).toBe("thread-1");
    });

    it("getProject returns undefined for non-existent channel", () => {
      expect(getProject("nonexistent")).toBeUndefined();
    });

    it("getAllProjects filters by guild", () => {
      registerProject("ch1", "/p1", "guild1");
      registerProject("ch2", "/p2", "guild1");
      registerProject("ch3", "/p3", "guild2");
      expect(getAllProjects("guild1")).toHaveLength(2);
      expect(getAllProjects("guild2")).toHaveLength(1);
      expect(getAllProjects("guild3")).toHaveLength(0);
    });

    it("unregisterProject removes project and cascades to sessions", () => {
      registerProject("ch1", "/p1", "guild1");
      upsertSession("s1", "ch1", null, "online");
      unregisterProject("ch1");
      expect(getProject("ch1")).toBeUndefined();
      expect(getSession("ch1")).toBeUndefined();
    });

    it("unregisterProject also clears agent selection", () => {
      registerProject("ch1", "/p1", "guild1");
      upsertChannelAgent("ch1", "guild1", "kiwoom");

      unregisterProject("ch1");
      expect(getChannelAgent("ch1")).toBeUndefined();
    });

    it("setAutoApprove toggles auto_approve flag", () => {
      registerProject("ch1", "/p1", "guild1");
      expect(getProject("ch1")!.auto_approve).toBe(0);

      setAutoApprove("ch1", true);
      expect(getProject("ch1")!.auto_approve).toBe(1);

      setAutoApprove("ch1", false);
      expect(getProject("ch1")!.auto_approve).toBe(0);
    });

    it("registerProject leaves agent selection unset", () => {
      registerProject("ch1", "/p1", "guild1");
      expect(getChannelAgentType("ch1")).toBeNull();
    });
  });

  describe("workspace profiles", () => {
    it("stores workspace default agent and allowed agents for a project path", () => {
      registerProject("ch1", "/work/git-review", "guild1");

      upsertWorkspaceProfile("/work/git-review", {
        defaultAgentType: "github-ai-review",
        allowedAgentTypes: ["github-ai-review", "git-issue-research"],
      });

      expect(getWorkspaceProfile("/work/git-review")).toMatchObject({
        project_path: "/work/git-review",
        default_agent_type: "github-ai-review",
        allowed_agent_types: ["github-ai-review", "git-issue-research"],
      });
      expect(getWorkspaceProfileForChannel("ch1")).toMatchObject({
        default_agent_type: "github-ai-review",
        allowed_agent_types: ["github-ai-review", "git-issue-research"],
      });
    });

    it("uses the workspace default agent when a channel has no override", () => {
      registerProject("ch1", "/work/frontend", "guild1");
      upsertWorkspaceProfile("/work/frontend", {
        defaultAgentType: "frontend-ui",
        allowedAgentTypes: ["frontend-ui"],
      });

      expect(getChannelAgentOverrideType("ch1")).toBeNull();
      expect(getEffectiveChannelAgentType("ch1")).toBe("frontend-ui");
      expect(getChannelAgentType("ch1")).toBe("frontend-ui");
    });

    it("lets a channel override the workspace default agent", () => {
      registerProject("ch1", "/work/frontend", "guild1");
      upsertWorkspaceProfile("/work/frontend", {
        defaultAgentType: "frontend-ui",
        allowedAgentTypes: ["frontend-ui", "discord-controller"],
      });
      upsertChannelAgent("ch1", "guild1", "discord-controller");

      expect(getChannelAgentOverrideType("ch1")).toBe("discord-controller");
      expect(getEffectiveChannelAgentType("ch1")).toBe("discord-controller");
    });

    it("treats a generic channel override as stronger than the workspace default", () => {
      registerProject("ch1", "/work/trading", "guild1");
      upsertWorkspaceProfile("/work/trading", {
        defaultAgentType: "kiwoom",
        allowedAgentTypes: ["kiwoom", "github-ai-review"],
      });
      upsertChannelAgent("ch1", "guild1", "generic");

      expect(getChannelAgentOverrideType("ch1")).toBe("generic");
      expect(getEffectiveChannelAgentType("ch1")).toBeNull();
      expect(getChannelAgentType("ch1")).toBeNull();
    });
  });

  describe("channel agent CRUD", () => {
    it("upsertChannelAgent + getChannelAgent", () => {
      upsertChannelAgent("ch1", "guild1", "kiwoom");
      const agent = getChannelAgent("ch1");
      expect(agent).toBeDefined();
      expect(agent!.agent_type).toBe("kiwoom");
    });

    it("upsertChannelAgent replaces existing type", () => {
      upsertChannelAgent("ch1", "guild1", "image-to-video");
      upsertChannelAgent("ch1", "guild1", "github-ai-review");
      expect(getChannelAgentOverrideType("ch1")).toBe("github-ai-review");
      expect(getChannelAgentType("ch1")).toBe("github-ai-review");
    });

    it("clearChannelAgent returns the channel to generic mode", () => {
      upsertChannelAgent("ch1", "guild1", "kiwoom");
      clearChannelAgent("ch1");
      expect(getChannelAgent("ch1")).toBeUndefined();
      expect(getChannelAgentType("ch1")).toBeNull();
    });
  });

  // ─── Session CRUD ───

  describe("custom agent CRUD", () => {
    it("upsertCustomAgent stores and returns a custom agent definition", () => {
      upsertCustomAgent("brand-audit", "Brand Audit", "Review naming, UX copy, and visible product trust cues.", "Reply as a brand reviewer.");

      const agent = getCustomAgent("brand-audit");
      expect(agent).toBeDefined();
      expect(agent!.type).toBe("brand-audit");
      expect(agent!.label).toBe("Brand Audit");
      expect(agent!.description).toContain("UX copy");
      expect(agent!.prompt_text).toBe("Reply as a brand reviewer.");
    });

    it("listCustomAgents returns custom agents in label order", () => {
      upsertCustomAgent("ops-notes", "Ops Notes", "Summarize release and incident follow-up work.");
      upsertCustomAgent("brand-audit", "Brand Audit", "Review naming, UX copy, and visible product trust cues.");

      expect(listCustomAgents().map((agent) => agent.type)).toEqual([
        "brand-audit",
        "ops-notes",
      ]);
    });

    it("deleteCustomAgent removes a saved custom agent definition", () => {
      upsertCustomAgent("brand-audit", "Brand Audit", "Review naming, UX copy, and visible product trust cues.");

      expect(deleteCustomAgent("brand-audit")).toBe(true);
      expect(getCustomAgent("brand-audit")).toBeUndefined();
      expect(listCustomAgents()).toEqual([]);
    });

    it("deleteCustomAgent returns false when the custom agent does not exist", () => {
      expect(deleteCustomAgent("missing-agent")).toBe(false);
    });

    it("updates custom agent prompt text when the same type is saved again", () => {
      upsertCustomAgent("brand-audit", "Brand Audit", "Review naming, UX copy, and visible product trust cues.", "First prompt");
      upsertCustomAgent("brand-audit", "Brand Audit", "Review naming, UX copy, and visible product trust cues.", "Second prompt");

      expect(getCustomAgent("brand-audit")!.prompt_text).toBe("Second prompt");
    });
  });

  describe("session CRUD", () => {
    beforeEach(() => {
      registerProject("ch1", "/p1", "guild1");
    });

    it("upsertSession + getSession", () => {
      upsertSession("s1", "ch1", "sdk-session-1", "online");
      const session = getSession("ch1");
      expect(session).toBeDefined();
      expect(session!.session_id).toBe("sdk-session-1");
      expect(session!.status).toBe("online");
    });

    it("upsertSession replaces existing session with same id", () => {
      upsertSession("s1", "ch1", null, "online");
      upsertSession("s1", "ch1", "sdk-1", "idle");
      const session = getSession("ch1");
      expect(session!.session_id).toBe("sdk-1");
      expect(session!.status).toBe("idle");
    });

    it("upsertSession keeps only one session row per channel", () => {
      upsertSession("s1", "ch1", "thread-1", "online");
      upsertSession("s2", "ch1", "thread-2", "idle");

      expect(getSession("ch1")!.session_id).toBe("thread-2");
    });

    it("upsertSession with null sessionId", () => {
      upsertSession("s1", "ch1", null, "online");
      const session = getSession("ch1");
      expect(session!.session_id).toBeNull();
    });

    it("updateSessionStatus changes status", () => {
      upsertSession("s1", "ch1", null, "online");
      updateSessionStatus("ch1", "waiting");
      expect(getSession("ch1")!.status).toBe("waiting");
    });

  });
});
