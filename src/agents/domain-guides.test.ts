import { describe, expect, it } from "vitest";

import { getDomainGuide } from "./domain-guides.js";

describe("domain guides", () => {
  it("routes frontend-ui reviews through the shared UI skills first", () => {
    const guide = getDomainGuide("frontend-ui");

    expect(guide).toBeTruthy();
    expect(guide).toContain("ui-workflow-orchestrator");
    expect(guide).toContain("ui-layout-no-card-overuse");
    expect(guide).toContain("frontend-testing-debugging");
    expect(guide).toContain("If those skills are unavailable");
  });
});
