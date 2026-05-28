import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  deleteProjectCommand,
  loadProjectCommandsManifest,
  parseProjectCommandArgs,
  upsertProjectCommand,
} from "./commands-manifest.js";

function createProjectRoot(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "commands-manifest-"));
}

function writeManifest(projectPath: string, manifest: Record<string, unknown>): void {
  const manifestPath = path.join(projectPath, ".codex-discord", "commands.json");
  fs.mkdirSync(path.dirname(manifestPath), { recursive: true });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
}

describe("project commands manifest", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("loads normalized project commands from .codex-discord/commands.json", () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);
    writeManifest(projectPath, {
      version: 1,
      commands: [
        {
          id: "watch.add",
          label: "Add Watch",
          description: "Add a market watch rule",
          fields: [
            {
              name: "category",
              type: "choice",
              required: true,
              options: ["gpu", "cpu", "ssd"],
            },
            {
              name: "price",
              type: "number",
              required: true,
            },
          ],
        },
      ],
    });

    const manifest = loadProjectCommandsManifest(projectPath);

    expect(manifest).toBeTruthy();
    expect(manifest?.commands).toHaveLength(1);
    expect(manifest?.commands[0]).toMatchObject({
      id: "watch.add",
      label: "Add Watch",
      fields: [
        {
          name: "category",
          type: "choice",
          required: true,
          options: ["gpu", "cpu", "ssd"],
        },
        {
          name: "price",
          type: "number",
          required: true,
        },
      ],
    });
  });

  it("coerces typed command args from slash-friendly key=value input", () => {
    const result = parseProjectCommandArgs(
      {
        id: "watch.add",
        label: "Add Watch",
        description: "Add a market watch rule",
        fields: [
          {
            name: "category",
            type: "choice",
            required: true,
            options: ["gpu", "cpu", "ssd"],
          },
          {
            name: "price",
            type: "number",
            required: true,
          },
          {
            name: "notify",
            type: "boolean",
            required: false,
          },
        ],
      },
      "category=gpu, price=500000, notify=true",
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("Expected command args to parse successfully.");
    }

    expect(result.args).toEqual({
      category: "gpu",
      price: 500000,
      notify: true,
    });
  });

  it("persists added and removed commands without rewriting controller code", () => {
    const projectPath = createProjectRoot();
    tempDirs.push(projectPath);

    upsertProjectCommand(projectPath, {
      id: "runtime.status",
      label: "Runtime Status",
      description: "Show the runtime status for this project",
      fields: [],
    });

    let manifest = loadProjectCommandsManifest(projectPath);
    expect(manifest?.commands).toHaveLength(1);
    expect(manifest?.commands[0]?.id).toBe("runtime.status");

    deleteProjectCommand(projectPath, "runtime.status");

    manifest = loadProjectCommandsManifest(projectPath);
    expect(manifest?.commands).toEqual([]);
  });
});
