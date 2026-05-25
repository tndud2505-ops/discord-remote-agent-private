import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolveUsedMarketProjectPath } from "./used-market-full.js";

describe("resolveUsedMarketProjectPath", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  function makeTempDir(): string {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "used-market-root-"));
    tempDirs.push(dir);
    return dir;
  }

  function writeCliMarker(root: string): void {
    const cliPath = path.join(root, "dist", "MCP", "logic", "index.js");
    fs.mkdirSync(path.dirname(cliPath), { recursive: true });
    fs.writeFileSync(cliPath, "console.log('{}');");
  }

  it("keeps the project path when the CLI exists directly under it", () => {
    const root = makeTempDir();
    writeCliMarker(root);

    expect(resolveUsedMarketProjectPath(root)).toBe(root);
  });

  it("resolves the known nested used-market workspace folder", () => {
    const parent = makeTempDir();
    const nested = path.join(parent, "used_market_gemini_cli_full_docs");
    writeCliMarker(nested);

    expect(resolveUsedMarketProjectPath(parent)).toBe(nested);
  });
});
