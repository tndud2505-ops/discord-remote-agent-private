import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  acquireProcessLock,
  parseLockFile,
  type ProcessSnapshot,
} from "./process-lock.js";

function createLockFilePath(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "process-lock-"));
  return path.join(root, ".bot.lock");
}

describe("parseLockFile", () => {
  it("supports the legacy pid-only lock format", () => {
    expect(parseLockFile("19440")).toEqual({
      pid: 19440,
      commandHint: null,
    });
  });

  it("supports the JSON lock format", () => {
    expect(parseLockFile(JSON.stringify({ pid: 222, commandHint: "dist/index.js" }))).toEqual({
      pid: 222,
      commandHint: "dist/index.js",
    });
  });
});

describe("acquireProcessLock", () => {
  it("reclaims a legacy lock when the pid now belongs to an unrelated process", () => {
    const lockFilePath = createLockFilePath();
    fs.writeFileSync(lockFilePath, "19440");

    const acquired = acquireProcessLock(lockFilePath, {
      currentPid: 5000,
      currentCommandHint: "dist/index.js",
      inspectProcess: (_pid: number): ProcessSnapshot => ({
        pid: 19440,
        name: "RuntimeBroker.exe",
        commandLine: "C:\\Windows\\System32\\RuntimeBroker.exe -Embedding",
      }),
    });

    expect(acquired).toBe(true);
    expect(parseLockFile(fs.readFileSync(lockFilePath, "utf8"))).toEqual({
      pid: 5000,
      commandHint: "dist/index.js",
    });
  });

  it("keeps a legacy lock when the pid still belongs to the packaged bot process", () => {
    const lockFilePath = createLockFilePath();
    fs.writeFileSync(lockFilePath, "37528");

    const acquired = acquireProcessLock(lockFilePath, {
      currentPid: 5000,
      currentCommandHint: "dist/index.js",
      inspectProcess: (_pid: number): ProcessSnapshot => ({
        pid: 37528,
        name: "CodexBot.exe",
        commandLine: "\"C:\\DeVelop\\Discord_Remote_Agent\\CodexBot.exe\" \"C:\\DeVelop\\Discord_Remote_Agent\\dist\\index.js\"",
      }),
    });

    expect(acquired).toBe(false);
    expect(parseLockFile(fs.readFileSync(lockFilePath, "utf8"))).toEqual({
      pid: 37528,
      commandHint: null,
    });
  });

  it("refuses to acquire when the existing lock still belongs to the bot process", () => {
    const lockFilePath = createLockFilePath();
    fs.writeFileSync(lockFilePath, JSON.stringify({ pid: 777, commandHint: "dist/index.js" }));

    const acquired = acquireProcessLock(lockFilePath, {
      currentPid: 888,
      currentCommandHint: "dist/index.js",
      inspectProcess: (_pid: number): ProcessSnapshot => ({
        pid: 777,
        name: "node.exe",
        commandLine: "node dist/index.js",
      }),
    });

    expect(acquired).toBe(false);
    expect(parseLockFile(fs.readFileSync(lockFilePath, "utf8"))).toEqual({
      pid: 777,
      commandHint: "dist/index.js",
    });
  });
});
