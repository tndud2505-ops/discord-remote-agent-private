import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const traySource = fs.readFileSync(path.join(process.cwd(), "tray", "CodexBotTray.cs"), "utf8");
const winStartSource = fs.readFileSync(path.join(process.cwd(), "win-start.bat"), "utf8");

function extractMethod(name: string): string {
  const start = traySource.indexOf(`private bool ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);

  const nextMethod = traySource.indexOf("\n    private ", start + 1);
  return traySource.slice(start, nextMethod >= 0 ? nextMethod : undefined);
}

function extractDefaultWinStartLaunchBlock(): string {
  const end = winStartSource.search(/\r?\n:install_startup/);
  const start = winStartSource.lastIndexOf('cd /d "%SCRIPT_DIR%"', end);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return winStartSource.slice(start, end);
}

function extractWinStartLabel(label: string): string {
  const start = winStartSource.search(new RegExp(`\\r?\\n:${label}\\r?\\n`));
  expect(start).toBeGreaterThanOrEqual(0);
  const next = winStartSource.slice(start + 1).search(/\r?\n:[A-Za-z_][A-Za-z0-9_]*\r?\n/);
  return next >= 0
    ? winStartSource.slice(start, start + 1 + next)
    : winStartSource.slice(start);
}

describe("Windows tray startup supervision", () => {
  it("keeps the legacy channel management code available behind the simplified tray", () => {
    expect(traySource).toContain("AddChannelWorkspaceManagerPanel");
    expect(traySource).toContain("Connected Channels");
    expect(traySource).toContain("Search channels");
    expect(traySource).toContain("Save Changes");
    expect(traySource).toContain("Remove Channel");
  });

  it("lets the tray dashboard connect a Discord channel to a folder and agent mode", () => {
    expect(traySource).toContain("Link Channel");
    expect(traySource).toContain("Channel ID");
    expect(traySource).toContain("Workspace Folder");
    expect(traySource).toContain("Save Channel Link");
    expect(traySource).toContain("connect-workspace");
    expect(traySource).toContain("--fresh-session");
  });

  it("splits the live tray control panel into minimal connect, commands, and agent tabs", () => {
    expect(traySource).toContain("activeControlPanelTab");
    expect(traySource).toContain("AddMinimalControlPanelTabs");
    expect(traySource).toContain("Connect");
    expect(traySource).toContain("Commands");
    expect(traySource).toContain("Modes");
  });

  it("opens to the connect flow by default", () => {
    expect(traySource).toContain('activeControlPanelTab = "connect"');
  });

  it("shows the workspace connection form only on the Connect tab", () => {
    expect(traySource).toContain('activeControlPanelTab == "connect"');
    expect(traySource).toContain("AddMinimalWorkspaceConnectPanel");
  });

  it("lets the tray dashboard window resize and recalculates the layout width", () => {
    expect(traySource).toContain("FormBorderStyle = FormBorderStyle.Sizable");
    expect(traySource).toContain("MaximizeBox = true");
    expect(traySource).toContain("MinimumSize = new Size");
    expect(traySource).toContain("SizeGripStyle = SizeGripStyle.Show");
    expect(traySource).toContain("RebuildControlPanelAfterResize");
    expect(traySource).toContain("ResizeEnd");
  });

  it("keeps the simplified dashboard practical for connection edits", () => {
    expect(traySource).toContain("RegistrationChoice");
    expect(traySource).toContain("Registered Channel");
    expect(traySource).toContain("SelectModeChoice");
    expect(traySource).toContain("AddMinimalWorkspaceConnectPanel");
    expect(traySource).toContain("Reset Next Session");
    expect(traySource).toContain("Save Channel Link");
    expect(traySource).toContain("Allowed Modes");
    expect(traySource).toContain("--allowed-agents");
  });

  it("lets operators add custom agents from the tray dashboard", () => {
    expect(traySource).toContain("upsert-custom-agent");
    expect(traySource).toContain("Add Mode Preset");
    expect(traySource).toContain("Mode ID");
    expect(traySource).toContain("Mode Description");
  });

  it("lets operators define and run project commands from the tray dashboard", () => {
    expect(traySource).toContain("AddMinimalCommandCatalogPanel");
    expect(traySource).toContain("Add Command");
    expect(traySource).toContain("Run Command");
    expect(traySource).toContain("commands-read");
    expect(traySource).toContain("commands-upsert");
    expect(traySource).toContain("commands-delete");
    expect(traySource).toContain("commands-run");
    expect(traySource).toContain("commands.json");
  });

  it("shows starter command templates in the tray so operators do not begin from a blank screen", () => {
    expect(traySource).toContain("Starter Templates");
    expect(traySource).toContain("Use Template");
    expect(traySource).toContain("runtime.status");
    expect(traySource).toContain("build.run");
    expect(traySource).toContain("watch.add");
  });

  it("makes the command editor explain ids and field entry more clearly", () => {
    expect(traySource).toContain("Start with a dotted id like `watch.add`.");
    expect(traySource).toContain("Leave Fields empty when the command should run without inputs.");
    expect(traySource).toContain("Field types: string, number, boolean, choice.");
  });

  it("keeps settings focused on required runtime fields and simple toggles", () => {
    expect(traySource).toContain("Discord Bot Token");
    expect(traySource).toContain("Discord Server ID");
    expect(traySource).toContain("Allowed User IDs");
    expect(traySource).toContain("Base Project Folder");
    expect(traySource).toContain("Show estimated cost");
    expect(traySource).toContain("Run on Windows startup");
  });

  it("lets operators delete any agent from the simplified tray dashboard", () => {
    expect(traySource).toContain("delete-custom-agent");
    expect(traySource).toContain("clear-agent-type");
    expect(traySource).toContain(".tray-hidden-agents");
    expect(traySource).toContain("Delete Mode");
  });

  it("lets the bot process own the lock file instead of writing a placeholder lock", () => {
    expect(traySource).not.toContain("echo running>");
  });

  it("does not report a stale lock as running when process probing fails", () => {
    const isRunning = extractMethod("IsRunning");

    expect(isRunning).not.toContain("catch { return true; }");
  });

  it("parses JSON and legacy lock files before probing the pid", () => {
    expect(winStartSource).toContain(":read_lock_pid");
    expect(winStartSource).toContain("ConvertFrom-Json");
    expect(winStartSource).not.toContain("for /f %%p in (%SCRIPT_DIR%\\.bot.lock)");
  });

  it("verifies the lock pid still belongs to this workspace bot before treating it as running", () => {
    expect(winStartSource).toContain(":lock_pid_is_bot_process");
    expect(winStartSource).toContain("node|bun|codexbot");
    expect(winStartSource).toContain("dist[\\\\/]index\\.js");
  });

  it("prefers the .NET v4 compiler when rebuilding the tray", () => {
    expect(winStartSource).toContain("Framework64\\v4.0.30319\\csc.exe");
    expect(traySource).toContain("Framework64\\\\v4.0.30319\\\\csc.exe");
  });

  it("stops the old tray before rebuilding the tray executable", () => {
    const stopTrayIndex = winStartSource.indexOf("Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'CodexBotTray*' }");
    const buildTrayIndex = winStartSource.indexOf("call :build_tray_if_needed");

    expect(stopTrayIndex).toBeGreaterThanOrEqual(0);
    expect(buildTrayIndex).toBeGreaterThanOrEqual(0);
    expect(stopTrayIndex).toBeLessThan(buildTrayIndex);
  });

  it("falls back to a Smart App Control compatible tray executable", () => {
    expect(winStartSource).toContain("CodexBotTray.build.exe");
    expect(winStartSource).toContain("CodexBotTray.legacy.exe");
    expect(winStartSource).toContain("CodexBotTray.exe");
    expect(winStartSource).toContain("$candidates = @($primary, $legacy, $fallback)");
    expect(winStartSource).toContain("Start-Process -FilePath $candidate");
  });

  it("rebuilds the primary tray build artifact from source before syncing the legacy executable", () => {
    expect(winStartSource).toContain("if not exist \"%TRAY_EXE%\"");
    expect(winStartSource).toContain("Get-Item '%TRAY_EXE%'");
    expect(winStartSource).toContain("/out:\"%TRAY_EXE%\"");
    expect(winStartSource).toContain("copy /y \"%TRAY_EXE%\" \"%TRAY_LEGACY_EXE%\"");
  });

  it("opens the tray UI without stopping or restarting an already running bot", () => {
    const defaultLaunch = extractDefaultWinStartLaunchBlock();

    expect(defaultLaunch).not.toContain("call :stop_bot");
    expect(defaultLaunch).toContain('set "BOT_ALREADY_RUNNING=0"');
    expect(defaultLaunch).toContain("call :is_running");
    expect(defaultLaunch).toContain('set "BOT_ALREADY_RUNNING=1"');
    expect(defaultLaunch).toContain('if "%BOT_ALREADY_RUNNING%"=="1"');
    expect(defaultLaunch).toContain("Bot already running. Opened UI only.");
  });

  it("starts the background server before opening the tray UI on a cold default launch", () => {
    const defaultLaunch = extractDefaultWinStartLaunchBlock();
    const coldStartIndex = defaultLaunch.lastIndexOf("call :start_background");
    const readyWaitIndex = defaultLaunch.lastIndexOf("call :wait_for_bot_ready");
    const coldTrayIndex = defaultLaunch.lastIndexOf("call :show_tray");

    expect(defaultLaunch).toContain("Bot started in background. Opened UI.");
    expect(coldStartIndex).toBeGreaterThanOrEqual(0);
    expect(readyWaitIndex).toBeGreaterThan(coldStartIndex);
    expect(coldTrayIndex).toBeGreaterThan(readyWaitIndex);
  });

  it("keeps forced restart as an explicit option instead of the default launch path", () => {
    expect(winStartSource).toContain('if "%~1"=="--restart"');
    expect(winStartSource).toContain("call :stop_bot >nul 2>&1");
  });

  it("starts the background bot through a detached cmd runner so the launcher can exit", () => {
    const startBackground = extractWinStartLabel("start_background");

    expect(startBackground).toContain("Start-Process -FilePath 'cmd.exe'");
    expect(startBackground).toContain(">>");
    expect(startBackground).not.toContain("-RedirectStandardOutput");
    expect(startBackground).not.toContain("-RedirectStandardError");
  });

  it("has a bounded wait for the bot process before showing the tray after startup", () => {
    const waitForBotReady = extractWinStartLabel("wait_for_bot_ready");

    expect(waitForBotReady).toContain("for /l %%i in (1,1,20)");
    expect(waitForBotReady).toContain("call :is_running");
    expect(waitForBotReady).toContain("Start-Sleep -Seconds 1");
    expect(waitForBotReady).not.toContain("timeout /t");
  });

  it("detects running bot processes with either Windows or POSIX dist path separators", () => {
    expect(winStartSource).toContain("dist[\\\\/]index\\.js");
    expect(winStartSource).not.toContain("*dist\\\\index.js*");
  });
});
