import { beforeEach, describe, expect, it, vi } from "vitest";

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
  clearSession,
  getSession,
  initDatabase,
  registerProject,
  upsertSession,
} from "./database.js";

describe("desktop database actions", () => {
  beforeEach(() => {
    initDatabase();
    registerProject("channel-1", "C:\\DeVelop\\KIWOM", "guild-1");
  });

  it("clears a stored session without deleting the project registration", () => {
    upsertSession("session-1", "channel-1", "thread-1", "online");

    clearSession("channel-1");

    const session = getSession("channel-1");
    expect(session).toBeDefined();
    expect(session?.session_id).toBeNull();
    expect(session?.status).toBe("idle");
  });
});
