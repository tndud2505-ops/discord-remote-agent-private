import fs from "node:fs";
import path from "node:path";

const MEDIA_EXTENSIONS = new Set([".mp4", ".webm", ".mov", ".gif"]);
const MEDIA_PATH_TOKEN_REGEX = /(?:[A-Za-z]:[\\/]|\.{1,2}[\\/]|\/)?[^\s"'`()\[\]<>]+(?:[\\/][^\s"'`()\[\]<>]+)*\.(?:mp4|webm|mov|gif)/gi;
const MEDIA_INLINE_CODE_REGEX = /`([^`\r\n]+\.(?:mp4|webm|mov|gif))`/gi;
const MEDIA_MARKDOWN_LINK_REGEX = /\(([^)\r\n]+\.(?:mp4|webm|mov|gif))\)/gi;

export const DISCORD_MEDIA_UPLOAD_LIMIT_BYTES = 25 * 1024 * 1024;

export interface GeneratedMediaOutput {
  absolutePath: string;
  displayPath: string;
  fileName: string;
  sizeBytes: number;
}

function collectMatches(regex: RegExp, text: string): string[] {
  const matches: string[] = [];
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    matches.push(match[1] ?? match[0]);
  }

  return matches;
}

function isWindowsAbsolute(candidate: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(candidate);
}

function isInsideProject(projectPath: string, candidatePath: string): boolean {
  const relative = path.relative(projectPath, candidatePath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function normalizeCandidate(candidate: string): string {
  return candidate
    .trim()
    .replace(/^<+|>+$/g, "")
    .replace(/^["'(]+|["')]+$/g, "");
}

function toAbsolutePath(projectPath: string, candidate: string): string {
  if (path.isAbsolute(candidate) || isWindowsAbsolute(candidate)) {
    return path.normalize(candidate);
  }

  return path.resolve(projectPath, candidate);
}

export function findGeneratedMediaOutputs(text: string, projectPath: string): GeneratedMediaOutput[] {
  const rawCandidates = [
    ...collectMatches(MEDIA_INLINE_CODE_REGEX, text),
    ...collectMatches(MEDIA_MARKDOWN_LINK_REGEX, text),
    ...collectMatches(MEDIA_PATH_TOKEN_REGEX, text),
  ];

  const seen = new Set<string>();
  const outputs: GeneratedMediaOutput[] = [];

  for (const rawCandidate of rawCandidates) {
    const candidate = normalizeCandidate(rawCandidate);
    if (!candidate || candidate.includes("://")) continue;

    const ext = path.extname(candidate).toLowerCase();
    if (!MEDIA_EXTENSIONS.has(ext)) continue;

    const absolutePath = toAbsolutePath(projectPath, candidate);
    if (!isInsideProject(projectPath, absolutePath)) continue;
    if (!fs.existsSync(absolutePath)) continue;

    const stat = fs.statSync(absolutePath);
    if (!stat.isFile()) continue;

    const key = process.platform === "win32" ? absolutePath.toLowerCase() : absolutePath;
    if (seen.has(key)) continue;
    seen.add(key);

    outputs.push({
      absolutePath,
      displayPath: path.relative(projectPath, absolutePath) || path.basename(absolutePath),
      fileName: path.basename(absolutePath),
      sizeBytes: stat.size,
    });
  }

  return outputs;
}
