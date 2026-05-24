import { describe, expect, it } from "vitest";
import { getAgentProfile, PRIMARY_AGENT_TYPES } from "./profiles.js";

describe("agent profiles", () => {
  it("exposes the primary agent types", () => {
    expect(PRIMARY_AGENT_TYPES).toEqual([
      "kiwoom",
      "image-to-video",
      "used-market-full",
      "github-ai-review",
      "discord-controller",
      "frontend-ui",
    ]);
  });

  it("returns a profile for kiwoom", () => {
    const profile = getAgentProfile("kiwoom");
    expect(profile.type).toBe("kiwoom");
    expect(profile.allowsMessageTasks).toBe(true);
    expect(profile.promptLines.join(" ")).toContain("Kiwoom");
  });

  it("returns a profile for used-market-full", () => {
    const profile = getAgentProfile("used-market-full");
    expect(profile.type).toBe("used-market-full");
    expect(profile.allowsMessageTasks).toBe(true);
  });

  it("returns a profile for GitHub AI review", () => {
    const profile = getAgentProfile("github-ai-review");
    expect(profile.type).toBe("github-ai-review");
    expect(profile.allowsMessageTasks).toBe(true);
    expect(profile.promptLines.join(" ")).toContain("GitHub");
  });

  it("returns a profile for the Discord controller workspace", () => {
    const profile = getAgentProfile("discord-controller");
    expect(profile.type).toBe("discord-controller");
    expect(profile.allowsMessageTasks).toBe(true);
    expect(profile.promptLines.join(" ")).toContain("Discord controller");
  });

  it("returns a profile for frontend UI work", () => {
    const profile = getAgentProfile("frontend-ui");
    expect(profile.type).toBe("frontend-ui");
    expect(profile.allowsMessageTasks).toBe(true);
    expect(profile.promptLines.join(" ")).toContain("rendered UI");
    expect(profile.promptLines.join(" ")).toContain("ui-workflow-orchestrator");
    expect(profile.promptLines.join(" ")).toContain("frontend-testing-debugging");
  });
});
