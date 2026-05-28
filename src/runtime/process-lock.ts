import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface ProcessSnapshot {
  pid: number;
  name: string | null;
  commandLine: string | null;
}

interface LockData {
  pid: number;
  commandHint: string | null;
}

interface AcquireProcessLockOptions {
  currentPid?: number;
  currentCommandHint?: string | null;
  inspectProcess?: (pid: number) => ProcessSnapshot | null;
}

function normalizeForMatch(value: string): string {
  return value.replace(/\\/g, "/").toLowerCase();
}

function looksLikeBotRuntime(processName: string | null): boolean {
  const normalized = (processName ?? "").toLowerCase();
  return normalized.includes("node")
    || normalized.includes("bun")
    || normalized.includes("codexbot");
}

function buildFallbackCommandHint(commandLine: string | null): boolean {
  const normalized = normalizeForMatch(commandLine ?? "");
  return normalized.includes("dist/index.js") || normalized.includes("src/index.ts");
}

function lockMatchesProcess(lock: LockData, processInfo: ProcessSnapshot | null): boolean {
  if (!processInfo) {
    return false;
  }

  const commandLine = processInfo.commandLine ?? "";
  if (lock.commandHint) {
    return normalizeForMatch(commandLine).includes(normalizeForMatch(lock.commandHint));
  }

  return looksLikeBotRuntime(processInfo.name) && buildFallbackCommandHint(commandLine);
}

export function parseLockFile(content: string): LockData | null {
  const trimmed = content.trim();
  if (!trimmed) {
    return null;
  }

  const legacyPid = Number.parseInt(trimmed, 10);
  if (Number.isFinite(legacyPid) && String(legacyPid) === trimmed) {
    return {
      pid: legacyPid,
      commandHint: null,
    };
  }

  try {
    const payload = JSON.parse(trimmed) as { pid?: unknown; commandHint?: unknown };
    const pid = Number(payload.pid);
    if (!Number.isFinite(pid) || pid <= 0) {
      return null;
    }

    return {
      pid,
      commandHint: typeof payload.commandHint === "string" && payload.commandHint.trim()
        ? payload.commandHint.trim()
        : null,
    };
  } catch {
    return null;
  }
}

function inspectProcessOnWindows(pid: number): ProcessSnapshot | null {
  const result = spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `$p = Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}"; if ($null -eq $p) { exit 3 }; $p | Select-Object Name, CommandLine | ConvertTo-Json -Compress`,
    ],
    { encoding: "utf8" },
  );

  if (result.status !== 0 || !result.stdout.trim()) {
    return null;
  }

  try {
    const payload = JSON.parse(result.stdout.trim()) as { Name?: unknown; CommandLine?: unknown };
    return {
      pid,
      name: typeof payload.Name === "string" ? payload.Name : null,
      commandLine: typeof payload.CommandLine === "string" ? payload.CommandLine : null,
    };
  } catch {
    return null;
  }
}

function inspectProcessOnUnix(pid: number): ProcessSnapshot | null {
  const result = spawnSync(
    "ps",
    ["-p", String(pid), "-o", "comm=", "-o", "command="],
    { encoding: "utf8" },
  );

  if (result.status !== 0 || !result.stdout.trim()) {
    return null;
  }

  const line = result.stdout.trim().split(/\r?\n/)[0] ?? "";
  if (!line) {
    return null;
  }

  const firstSpace = line.indexOf(" ");
  const name = firstSpace === -1 ? line : line.slice(0, firstSpace).trim();
  const commandLine = firstSpace === -1 ? line : line.slice(firstSpace + 1).trim();

  return {
    pid,
    name: name || null,
    commandLine: commandLine || null,
  };
}

export function inspectProcess(pid: number): ProcessSnapshot | null {
  if (!Number.isFinite(pid) || pid <= 0) {
    return null;
  }

  if (process.platform === "win32") {
    return inspectProcessOnWindows(pid);
  }

  return inspectProcessOnUnix(pid);
}

export function buildCurrentCommandHint(argv = process.argv, cwd = process.cwd()): string | null {
  const args = argv.slice(1).map((arg) => {
    if (!arg) {
      return "";
    }

    const resolved = path.resolve(arg);
    const relative = path.relative(cwd, resolved);
    if (!relative.startsWith("..") && !path.isAbsolute(relative)) {
      return relative.replace(/\\/g, "/");
    }

    return arg.replace(/\\/g, "/");
  }).filter(Boolean);

  return args.length > 0 ? args.join(" ") : null;
}

export function acquireProcessLock(
  lockFilePath: string,
  options: AcquireProcessLockOptions = {},
): boolean {
  const currentPid = options.currentPid ?? process.pid;
  const currentCommandHint = options.currentCommandHint ?? buildCurrentCommandHint();
  const inspect = options.inspectProcess ?? inspectProcess;

  try {
    if (fs.existsSync(lockFilePath)) {
      const existing = parseLockFile(fs.readFileSync(lockFilePath, "utf8"));
      if (existing && lockMatchesProcess(existing, inspect(existing.pid))) {
        return false;
      }
    }

    fs.writeFileSync(
      lockFilePath,
      JSON.stringify({
        pid: currentPid,
        commandHint: currentCommandHint,
      }),
    );
    return true;
  } catch {
    return false;
  }
}

export function releaseProcessLock(lockFilePath: string): void {
  try {
    fs.unlinkSync(lockFilePath);
  } catch {
    // ignore
  }
}
