@echo off
chcp 65001 >nul 2>&1
setlocal EnableExtensions EnableDelayedExpansion

set "SCRIPT_DIR=%~dp0"
if "%SCRIPT_DIR:~-1%"=="\" set "SCRIPT_DIR=%SCRIPT_DIR:~0,-1%"
set "ENV_FILE=%SCRIPT_DIR%\.env"
set "TRAY_EXE=%SCRIPT_DIR%\tray\CodexBotTray.build.exe"
set "TRAY_FALLBACK_EXE=%SCRIPT_DIR%\tray\CodexBotTray.legacy.exe"
set "TRAY_LEGACY_EXE=%SCRIPT_DIR%\tray\CodexBotTray.exe"
set "TRAY_SRC=%SCRIPT_DIR%\tray\CodexBotTray.cs"
set "BOT_EXE=%SCRIPT_DIR%\CodexBot.exe"
set "LOG_FILE=%SCRIPT_DIR%\bot.log"
set "STARTUP_DIR=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "STARTUP_CMD=%STARTUP_DIR%\Codex Discord Controller.cmd"

where node >nul 2>&1
if errorlevel 1 (
    echo Node.js not found. Please run install.bat first.
    exit /b 1
)

call :prepare_bot_exe

if "%~1"=="--stop" (
    call :stop_bot
    echo Stopped.
    exit /b 0
)

if "%~1"=="--status" (
    call :is_running
    if errorlevel 1 (
        echo Stopped.
    ) else (
        echo Running.
    )
    exit /b 0
)

if "%~1"=="--install-startup" (
    call :install_startup
    exit /b %errorlevel%
)

if "%~1"=="--uninstall-startup" (
    call :uninstall_startup
    exit /b %errorlevel%
)

if "%~1"=="--fg" (
    cd /d "%SCRIPT_DIR%"
    call :build_if_needed
    call :ensure_sqlite
    call :stop_bot >nul 2>&1
    echo Starting in foreground...
    node "%SCRIPT_DIR%\dist\index.js"
    exit /b %errorlevel%
)

if "%~1"=="--restart" (
    cd /d "%SCRIPT_DIR%"
    call :build_if_needed
    call :ensure_sqlite
    call :stop_bot >nul 2>&1
    powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'CodexBotTray*' } | Stop-Process -Force -ErrorAction SilentlyContinue"
    call :build_tray_if_needed
    if not exist "%ENV_FILE%" (
        call :show_tray
        echo .env not found. Please configure settings from the tray icon.
        exit /b 0
    )
    call :start_background
    call :wait_for_bot_ready
    if errorlevel 1 (
        call :show_tray
        echo Bot restart requested, but running status was not confirmed. Opened UI.
        echo Stop: win-start.bat --stop
        echo Status: win-start.bat --status
        echo Log: type bot.log
        exit /b 1
    )
    call :show_tray
    echo Bot restarted in background. Opened UI.
    echo Stop: win-start.bat --stop
    echo Status: win-start.bat --status
    echo Log: type bot.log
    exit /b 0
)

cd /d "%SCRIPT_DIR%"
set "BOT_ALREADY_RUNNING=0"
call :is_running
if not errorlevel 1 set "BOT_ALREADY_RUNNING=1"
if "%BOT_ALREADY_RUNNING%"=="0" (
    call :build_if_needed
    call :ensure_sqlite
)
powershell -NoProfile -ExecutionPolicy Bypass -Command "Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.ProcessName -like 'CodexBotTray*' } | Stop-Process -Force -ErrorAction SilentlyContinue"
call :build_tray_if_needed

if not exist "%ENV_FILE%" (
    call :show_tray
    echo .env not found. Please configure settings from the tray icon.
    echo Stop: win-start.bat --stop
    echo Status: win-start.bat --status
    echo Log: type bot.log
    exit /b 0
)

if "%BOT_ALREADY_RUNNING%"=="1" (
    call :show_tray
    echo Bot already running. Opened UI only.
    echo Stop: win-start.bat --stop
    echo Status: win-start.bat --status
    echo Log: type bot.log
    exit /b 0
)

call :start_background
call :wait_for_bot_ready
if errorlevel 1 (
    call :show_tray
    echo Bot start requested, but running status was not confirmed. Opened UI.
    echo Stop: win-start.bat --stop
    echo Status: win-start.bat --status
    echo Log: type bot.log
    exit /b 1
)
call :show_tray
echo Bot started in background. Opened UI.
echo Stop: win-start.bat --stop
echo Status: win-start.bat --status
echo Log: type bot.log
exit /b 0

:install_startup
if not exist "%STARTUP_DIR%" mkdir "%STARTUP_DIR%" >nul 2>&1
(
    echo @echo off
    echo cd /d "%SCRIPT_DIR%"
    echo call "%SCRIPT_DIR%\win-start.bat"
) > "%STARTUP_CMD%"
echo Installed Windows startup entry:
echo %STARTUP_CMD%
exit /b 0

:uninstall_startup
if exist "%STARTUP_CMD%" del "%STARTUP_CMD%" >nul 2>&1
echo Removed Windows startup entry.
exit /b 0

:prepare_bot_exe
set "NODE_EXE="
for /f "delims=" %%i in ('where node 2^>nul') do (
    if not defined NODE_EXE set "NODE_EXE=%%i"
)
if defined NODE_EXE (
    copy /y "%NODE_EXE%" "%BOT_EXE%" >nul 2>&1
)
exit /b 0

:build_if_needed
if not exist "%SCRIPT_DIR%\dist\index.js" (
    echo Building project...
    call npm.cmd run build
    exit /b %errorlevel%
)

for /f %%t in ('powershell -NoProfile -Command "(Get-ChildItem '%SCRIPT_DIR%\src' -Recurse -Filter *.ts | Sort-Object LastWriteTime -Descending | Select-Object -First 1).LastWriteTime.Ticks"') do set "SRC_TIME=%%t"
for /f %%t in ('powershell -NoProfile -Command "(Get-Item '%SCRIPT_DIR%\dist\index.js').LastWriteTime.Ticks"') do set "DIST_TIME=%%t"
if "!SRC_TIME!" gtr "!DIST_TIME!" (
    echo Source changed. Rebuilding...
    call npm.cmd run build
    exit /b %errorlevel%
)
exit /b 0

:ensure_sqlite
node -e "require('./node_modules/better-sqlite3/build/Release/better_sqlite3.node')" >nul 2>&1
if errorlevel 1 (
    echo Rebuilding better-sqlite3...
    call npm.cmd rebuild better-sqlite3
)
exit /b 0

:build_tray_if_needed
set "NEED_TRAY_BUILD=0"
if not exist "%TRAY_EXE%" (
    set "NEED_TRAY_BUILD=1"
) else (
    for /f %%a in ('powershell -NoProfile -Command "if ((Get-Item '%TRAY_SRC%').LastWriteTime -gt (Get-Item '%TRAY_EXE%').LastWriteTime) { '1' } else { '0' }"') do set "NEED_TRAY_BUILD=%%a"
)
if not "!NEED_TRAY_BUILD!"=="1" (
    exit /b 0
)
if not exist "%TRAY_SRC%" exit /b 0

set "CSC="
if exist "%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" (
    set "CSC=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
)
if not defined CSC if exist "%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe" (
    set "CSC=%WINDIR%\Microsoft.NET\Framework\v4.0.30319\csc.exe"
)
if not defined CSC exit /b 0

for %%d in ("%CSC%") do set "CSC_DIR=%%~dpd"
"%CSC%" /nologo /target:winexe /out:"%TRAY_EXE%" /reference:"%CSC_DIR%System.Windows.Forms.dll" /reference:"%CSC_DIR%System.Drawing.dll" /reference:"%CSC_DIR%System.Web.Extensions.dll" "%TRAY_SRC%"
if errorlevel 1 exit /b %errorlevel%
copy /y "%TRAY_EXE%" "%TRAY_LEGACY_EXE%" >nul 2>&1
exit /b 0

:show_tray
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$primary = '%TRAY_EXE%';" ^
    "$fallback = '%TRAY_FALLBACK_EXE%';" ^
    "$legacy = '%TRAY_LEGACY_EXE%';" ^
    "$started = $false;" ^
    "$candidates = @($primary, $legacy, $fallback) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -Unique;" ^
    "foreach ($candidate in $candidates) {" ^
    "  try {" ^
    "    $p = Start-Process -FilePath $candidate -ArgumentList '--show' -PassThru -ErrorAction Stop;" ^
    "    Start-Sleep -Milliseconds 800;" ^
    "    if (-not $p.HasExited) { $started = $true; break }" ^
    "  } catch { }" ^
    "}"
exit /b 0

:start_background
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$wd = '%SCRIPT_DIR%';" ^
    "$entry = Join-Path $wd 'dist\index.js';" ^
    "$runner = Join-Path $wd 'CodexBot.exe';" ^
    "if (-not (Test-Path $runner)) { $runner = 'node' }" ^
    "$stdout = Join-Path $wd 'bot.log';" ^
    "$stderr = Join-Path $wd 'bot.err.log';" ^
    "$q = [char]34;" ^
    "function Q([string]$value) { $q + ($value -replace $q, ($q + $q)) + $q }" ^
    "$cmd = '/c cd /d ' + (Q $wd) + ' && ' + (Q $runner) + ' ' + (Q $entry) + ' >> ' + (Q $stdout) + ' 2>> ' + (Q $stderr);" ^
    "Start-Process -FilePath 'cmd.exe' -ArgumentList $cmd -WorkingDirectory $wd -WindowStyle Hidden"
exit /b 0

:wait_for_bot_ready
for /l %%i in (1,1,20) do (
    call :is_running >nul 2>&1
    if not errorlevel 1 exit /b 0
    powershell -NoProfile -Command "Start-Sleep -Seconds 1" >nul 2>&1
)
exit /b 1

:stop_bot
taskkill /im CodexBot.exe /f >nul 2>&1
taskkill /im node.exe /fi "WINDOWTITLE eq CodexDiscordBot" /f >nul 2>&1
call :read_lock_pid
if not errorlevel 1 if defined LOCK_PID (
    call :lock_pid_is_bot_process >nul 2>&1
    if not errorlevel 1 (
        powershell -NoProfile -ExecutionPolicy Bypass -Command "Stop-Process -Id !LOCK_PID! -Force -ErrorAction SilentlyContinue"
    )
)
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$ws = [regex]::Escape('%SCRIPT_DIR%');" ^
    "$procs = Get-CimInstance Win32_Process | Where-Object {" ^
    "  ($_.Name -in @('node.exe','CodexBot.exe')) -and $_.CommandLine -and ($_.CommandLine -match $ws) -and ($_.CommandLine -match 'dist[\\/]index\.js')" ^
    "};" ^
    "$procs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
del "%SCRIPT_DIR%\.bot.lock" >nul 2>&1
exit /b 0

:read_lock_pid
set "LOCK_PID="
if not exist "%SCRIPT_DIR%\.bot.lock" exit /b 1
for /f "usebackq delims=" %%p in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "$path = '%SCRIPT_DIR%\.bot.lock'; try { $raw = Get-Content -LiteralPath $path -Raw -ErrorAction Stop; $trim = $raw.Trim(); if (-not $trim) { exit 1 }; if ($trim -match '^\d+$') { Write-Output $trim; exit 0 }; $payload = $trim | ConvertFrom-Json -ErrorAction Stop; if ($null -eq $payload.pid) { exit 1 }; Write-Output ([int]$payload.pid); exit 0 } catch { exit 1 }"`) do (
    set "LOCK_PID=%%p"
)
if defined LOCK_PID exit /b 0
exit /b 1

:lock_pid_is_bot_process
if not defined LOCK_PID exit /b 1
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$p = Get-CimInstance Win32_Process -Filter ""ProcessId = !LOCK_PID!"" -ErrorAction SilentlyContinue;" ^
    "if (-not $p) { exit 1 }" ^
    "$name = (($p.Name | Out-String).Trim()).ToLower();" ^
    "$cmd = ($p.CommandLine | Out-String).Trim();" ^
    "$ws = [regex]::Escape('%SCRIPT_DIR%');" ^
    "$isBot = (($name -match 'node|bun|codexbot') -and $cmd -match $ws -and $cmd -match 'dist[\\/]index\.js');" ^
    "if ($isBot) { exit 0 } else { exit 1 }"
exit /b %errorlevel%

:is_running
if exist "%SCRIPT_DIR%\.bot.lock" (
    call :read_lock_pid
    if not errorlevel 1 if defined LOCK_PID (
        call :lock_pid_is_bot_process >nul 2>&1
        if not errorlevel 1 exit /b 0
    )
    del "%SCRIPT_DIR%\.bot.lock" >nul 2>&1
)
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
    "$ws = [regex]::Escape('%SCRIPT_DIR%');" ^
    "$procs = Get-CimInstance Win32_Process | Where-Object {" ^
    "  ($_.Name -in @('node.exe','CodexBot.exe')) -and $_.CommandLine -and ($_.CommandLine -match $ws) -and ($_.CommandLine -match 'dist[\\/]index\.js')" ^
    "};" ^
    "if ($procs) { exit 0 } else { exit 1 }"
exit /b %errorlevel%
