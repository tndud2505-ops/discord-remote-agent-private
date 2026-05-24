import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("better-sqlite3", async () => {
  const actual = await vi.importActual("better-sqlite3") as any;
  const RealDatabase = actual.default;
  return {
    default: function MemoryDatabase(_path: string, options?: object) {
      return new RealDatabase(":memory:", options);
    },
  };
});

import { initDatabase, upsertCustomAgent } from "../db/database.js";
import { getAgentCatalogEntry, listAgentCatalog } from "./catalog.js";

describe("agent catalog", () => {
  beforeEach(() => {
    initDatabase();
  });

  it("merges built-in and custom agents into one catalog", () => {
    upsertCustomAgent("brand-audit", "Brand Audit", "Review naming, UX copy, and visible product trust cues.");

    const catalog = listAgentCatalog();

    expect(catalog.some((agent) => agent.type === "kiwoom")).toBe(true);
    expect(catalog.some((agent) => agent.type === "brand-audit")).toBe(true);
    expect(catalog.find((agent) => agent.type === "brand-audit")).toMatchObject({
      label: "Brand Audit",
      isBuiltIn: false,
    });
  });

  it("builds a runnable default profile for custom agents", () => {
    upsertCustomAgent("brand-audit", "Brand Audit", "Review naming, UX copy, and visible product trust cues.");

    const agent = getAgentCatalogEntry("brand-audit");

    expect(agent).toBeTruthy();
    expect(agent?.allowsMessageTasks).toBe(true);
    expect(agent?.promptLines.join(" ")).toContain("Brand Audit");
    expect(agent?.promptLines.join(" ")).toContain("UX copy");
  });
});
