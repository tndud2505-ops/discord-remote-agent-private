import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { findGeneratedMediaOutputs } from "./media-output.js";

const tempDirs: string[] = [];

function makeTempProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "codex-discord-media-"));
  tempDirs.push(dir);
  return dir;
}

function writeFile(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, "media");
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("findGeneratedMediaOutputs", () => {
  it("finds generated media from plain paths, inline code, and markdown links", () => {
    const projectPath = makeTempProject();
    const plainPath = path.join(projectPath, "output", "demo.mp4");
    const codePath = path.join(projectPath, "renders", "final render.webm");
    const linkPath = path.join(projectPath, "gifs", "loop.gif");

    writeFile(plainPath);
    writeFile(codePath);
    writeFile(linkPath);

    const text = [
      "Saved video to output/demo.mp4",
      "Preview: `renders/final render.webm`",
      `Share this too: [loop](${path.join("gifs", "loop.gif")})`,
    ].join("\n");

    const outputs = findGeneratedMediaOutputs(text, projectPath);
    expect(outputs.map((item) => item.absolutePath).sort()).toEqual([plainPath, codePath, linkPath].sort());
  });

  it("ignores missing files, duplicates, and paths outside the project", () => {
    const projectPath = makeTempProject();
    const insidePath = path.join(projectPath, "clips", "shot.mov");
    const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), "codex-discord-outside-"));
    const outsidePath = path.join(outsideRoot, "secret.mp4");

    tempDirs.push(outsideRoot);
    writeFile(insidePath);
    writeFile(outsidePath);

    const text = [
      "Created clips/shot.mov",
      "Created clips/shot.mov again",
      `Ignore this: ${outsidePath}`,
      "Missing file: output/missing.mp4",
    ].join("\n");

    const outputs = findGeneratedMediaOutputs(text, projectPath);
    expect(outputs).toHaveLength(1);
    expect(outputs[0]?.absolutePath).toBe(insidePath);
  });
});
