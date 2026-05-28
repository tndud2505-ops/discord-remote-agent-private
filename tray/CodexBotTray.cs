using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;

class CodexBotTray : Form
{
    private sealed class ModeChoice
    {
        public string Label;
        public string Value;

        public ModeChoice(string label, string value)
        {
            Label = label;
            Value = value;
        }

        public override string ToString()
        {
            return Label;
        }
    }

    private sealed class RegistrationChoice
    {
        public string Label;
        public string ChannelId;
        public string GuildId;
        public string ProjectPath;
        public string AgentType;
        public string WorkspaceDefaultAgentType;
        public string AllowedAgentsCsv;

        public RegistrationChoice(string label, string channelId, string guildId, string projectPath, string agentType, string workspaceDefaultAgentType = "", string allowedAgentsCsv = "")
        {
            Label = label;
            ChannelId = channelId;
            GuildId = guildId;
            ProjectPath = projectPath;
            AgentType = agentType;
            WorkspaceDefaultAgentType = workspaceDefaultAgentType;
            AllowedAgentsCsv = allowedAgentsCsv;
        }

        public override string ToString()
        {
            return Label;
        }
    }

    private sealed class RuntimeContractSettings
    {
        public bool Exists;
        public string RootDir = ".codex-discord";
        public string InboxDir = "inbox";
        public string OutboxDir = "outbox";
        public string SyncCommandText = "";
    }

    private sealed class RuntimeContractPreview
    {
        public string ContractPath;
        public string RootPath;
        public string InboxPendingPath;
        public string OutboxPendingPath;
        public string OutboxProcessingPath;
        public string OutboxSentPath;
    }

    [DllImport("user32.dll", CharSet = CharSet.Auto)]
    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, string lParam);
    private const int EM_SETCUEBANNER = 0x1501;

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;

    private NotifyIcon trayIcon;
    private System.Windows.Forms.Timer refreshTimer;
    private System.Windows.Forms.Timer updateCheckTimer;
    private string botDir;
    private string envPath;
    private string taskName = "CodexDiscordBot";
    private string currentVersion = "unknown";
    private bool updateAvailable = false;
    private string cachedReleaseNotes = "";
    private string cachedNewVersion = "";
    private string resolvedCodexCommand = null;
    private Dictionary<string, object> usageData = null;
    private Dictionary<string, object> registrySnapshot = null;
    private DateTime? registryLastFetched = null;
    private string registryError = "";
    private DateTime? usageLastFetched = null;
    private DateTime lastUsageAttempt = DateTime.MinValue;
    private bool lastPanelRunning = false;
    private bool botStarting = false;
    private Color lastIconColor = Color.Empty;
    private IntPtr lastHIcon = IntPtr.Zero;
    private string lastStatusText = "";
    private string activeControlPanelTab = "connect";
    private string selectedRegistryChannelId = "";
    private string channelFilterText = "";
    private int lastControlPanelClientWidth = 0;
    private const string UsageUrl = "https://chatgpt.com/codex/settings/usage";
    private string hiddenAgentsPath;
    private HashSet<string> hiddenAgentTypes = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

    // Language support
    private string langPrefFile;
    private bool isKorean = false;

    public CodexBotTray()
    {
        botDir = Path.GetDirectoryName(Path.GetDirectoryName(Application.ExecutablePath));
        envPath = Path.Combine(botDir, ".env");
        langPrefFile = Path.Combine(botDir, ".tray-lang");
        hiddenAgentsPath = Path.Combine(botDir, ".tray-hidden-agents");
        hiddenAgentTypes = LoadHiddenAgentTypes();

        // Load saved language preference
        try
        {
            if (File.Exists(langPrefFile))
            {
                string saved = File.ReadAllText(langPrefFile).Trim();
                isKorean = (saved == "kr");
            }
        }
        catch { }

        this.ShowInTaskbar = false;
        this.WindowState = FormWindowState.Minimized;
        this.FormBorderStyle = FormBorderStyle.None;
        this.Opacity = 0;

        currentVersion = GetVersion();
        LoadUsageCache();

        trayIcon = new NotifyIcon();
        trayIcon.Visible = true;
        // Left-click opens control panel window
        trayIcon.MouseClick += (s, e) => {
            if (e.Button == MouseButtons.Left)
            {
                ShowControlPanel();
            }
        };
        UpdateStatus();
        BuildMenu();

        refreshTimer = new System.Windows.Forms.Timer();
        refreshTimer.Interval = 5000;
        refreshTimer.Tick += (s, e) => { try { if (UpdateStatus()) BuildMenu(); } catch { } };
        refreshTimer.Start();

        // Check for updates every 5 hours
        updateCheckTimer = new System.Windows.Forms.Timer();
        updateCheckTimer.Interval = 18000000;
        updateCheckTimer.Tick += (s, e) => { try { CheckForUpdates(); BuildMenu(); } catch { } };
        updateCheckTimer.Start();

        // Initial update check
        CheckForUpdates();

        bool showPanel = false;
        string[] args = Environment.GetCommandLineArgs();
        for (int i = 0; i < args.Length; i++)
        {
            if (args[i] == "--show") showPanel = true;
        }

        if (!IsEnvConfigured())
        {
            // .env 없거나 설정 안 됐으면 패널 열기 (패널에서 설정 버튼 제공)
            System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
            t.Interval = 500;
            t.Tick += (s, e) => { t.Stop(); ShowControlPanel(); };
            t.Start();
        }
        else if (!IsRunning())
        {
            // .env 있고 봇이 안 돌고 있으면 자동 시작
            System.Windows.Forms.Timer t = new System.Windows.Forms.Timer();
            t.Interval = 1000;
            t.Tick += (s, e) => { t.Stop(); StartBot(null, null); };
            t.Start();
        }

        if (showPanel)
        {
            System.Windows.Forms.Timer st = new System.Windows.Forms.Timer();
            st.Interval = 1500;
            st.Tick += (s, e) => { st.Stop(); ShowControlPanel(); };
            st.Start();
        }
    }

    // --- Localization ---
    private string L(string en, string kr)
    {
        return isKorean ? kr : en;
    }

    private void SetLanguage(bool korean)
    {
        isKorean = korean;
        try { File.WriteAllText(langPrefFile, korean ? "kr" : "en"); } catch { }
        UpdateStatus();
        BuildMenu();
    }

    private bool IsRunning()
    {
        // 1. Check CodexBot.exe process
        try
        {
            if (Process.GetProcessesByName("CodexBot").Length > 0) return true;
        }
        catch { }
        // 2. Check lock file written by the bot process itself.
        string lockFile = Path.Combine(botDir, ".bot.lock");
        if (File.Exists(lockFile))
        {
            try
            {
                string lockText = File.ReadAllText(lockFile).Trim();
                int pid;
                if (int.TryParse(lockText, out pid))
                {
                    try
                    {
                        var lockedProcess = Process.GetProcessById(pid);
                        if (!lockedProcess.HasExited) return true;
                    }
                    catch { }
                }

                // Fall back to a command-line probe in case the pid file was not updated cleanly.
                var proc = new Process();
                proc.StartInfo.FileName = "powershell";
                string escapedBotDir = botDir.Replace("'", "''");
                proc.StartInfo.Arguments =
                    "-NoProfile -Command \"$ws = [regex]::Escape('" + escapedBotDir + "'); " +
                    "$procs = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object { " +
                    "($_.Name -in @('node.exe','CodexBot.exe')) -and $_.CommandLine -and ($_.CommandLine -match $ws) -and ($_.CommandLine -match 'dist[\\\\/]index\\.js') " +
                    "}; if ($procs) { exit 0 } else { exit 1 }\"";
                proc.StartInfo.UseShellExecute = false;
                proc.StartInfo.CreateNoWindow = true;
                proc.Start();
                bool probeExited = proc.WaitForExit(5000);
                if (!probeExited)
                {
                    try { proc.Kill(); } catch { }
                }
                else if (proc.ExitCode == 0) return true;
                try { File.Delete(lockFile); } catch { }
            }
            catch
            {
                try { File.Delete(lockFile); } catch { }
            }
        }
        return false;
    }

    private string GetVersion()
    {
        try
        {
            return RunCmdOutput("git", "-C \"" + botDir + "\" describe --tags --always").Trim();
        }
        catch { return "unknown"; }
    }

    private void CheckForUpdates()
    {
        try
        {
            RunCmdOutput("git", "-C \"" + botDir + "\" fetch origin main --tags");
            string local = RunCmdOutput("git", "-C \"" + botDir + "\" rev-parse HEAD").Trim();
            string remote = RunCmdOutput("git", "-C \"" + botDir + "\" rev-parse origin/main").Trim();
            updateAvailable = !string.IsNullOrEmpty(local) && !string.IsNullOrEmpty(remote) && local != remote;
            if (updateAvailable) FetchReleaseNotes();
        }
        catch { updateAvailable = false; }
    }

    private string ExtractTag(string version)
    {
        var parts = version.Split('-');
        if (parts.Length >= 3 && parts[parts.Length - 1].StartsWith("g"))
        {
            var tagParts = new string[parts.Length - 2];
            Array.Copy(parts, tagParts, parts.Length - 2);
            return string.Join("-", tagParts);
        }
        return version;
    }

    private int[] ParseVersion(string tag)
    {
        string cleaned = tag.StartsWith("v") ? tag.Substring(1) : tag;
        var parts = cleaned.Split('.');
        var result = new int[parts.Length];
        for (int i = 0; i < parts.Length; i++)
        {
            int.TryParse(parts[i], out result[i]);
        }
        return result;
    }

    private bool IsNewerVersion(int[] a, int[] b)
    {
        int len = Math.Max(a.Length, b.Length);
        for (int i = 0; i < len; i++)
        {
            int av = i < a.Length ? a[i] : 0;
            int bv = i < b.Length ? b[i] : 0;
            if (av > bv) return true;
            if (av < bv) return false;
        }
        return false;
    }

    private string UsageCachePath()
    {
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex", "rate-limits-cache.json");
    }

    private string RuntimeCachePath()
    {
        return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".codex", "codex-discord-runtime.json");
    }

    private string ResolveCodexCommand()
    {
        if (!string.IsNullOrWhiteSpace(resolvedCodexCommand) && CommandWorks(resolvedCodexCommand))
            return resolvedCodexCommand;

        try
        {
            string runtimeCache = RuntimeCachePath();
            if (File.Exists(runtimeCache))
            {
                var serializer = new JavaScriptSerializer();
                var payload = serializer.DeserializeObject(File.ReadAllText(runtimeCache)) as Dictionary<string, object>;
                if (payload != null && payload.ContainsKey("codexCommand"))
                {
                    string cachedCommand = payload["codexCommand"] as string;
                    if (!string.IsNullOrWhiteSpace(cachedCommand) && CommandWorks(cachedCommand))
                    {
                        resolvedCodexCommand = cachedCommand;
                        return resolvedCodexCommand;
                    }
                }
            }
        }
        catch { }

        string[] candidates = new string[] { "codex.cmd", "codex.exe", "codex" };
        foreach (string candidate in candidates)
        {
            if (!CommandWorks(candidate)) continue;
            resolvedCodexCommand = candidate;
            SaveRuntimeCache(candidate);
            return resolvedCodexCommand;
        }

        resolvedCodexCommand = "codex.cmd";
        return resolvedCodexCommand;
    }

    private bool CommandWorks(string command)
    {
        try
        {
            var proc = new Process();
            proc.StartInfo.FileName = command;
            proc.StartInfo.Arguments = "--version";
            proc.StartInfo.UseShellExecute = false;
            proc.StartInfo.RedirectStandardOutput = true;
            proc.StartInfo.RedirectStandardError = true;
            proc.StartInfo.CreateNoWindow = true;
            proc.StartInfo.WorkingDirectory = botDir;
            proc.Start();
            if (!proc.WaitForExit(10000))
            {
                try { proc.Kill(); } catch { }
                return false;
            }
            return proc.ExitCode == 0;
        }
        catch
        {
            return false;
        }
    }

    private void SaveRuntimeCache(string codexCommand)
    {
        try
        {
            string runtimeCache = RuntimeCachePath();
            Directory.CreateDirectory(Path.GetDirectoryName(runtimeCache));
            var serializer = new JavaScriptSerializer();
            var payload = new Dictionary<string, object>();
            payload["codexCommand"] = codexCommand;
            File.WriteAllText(runtimeCache, serializer.Serialize(payload));
        }
        catch { }
    }

    private void LoadUsageCache()
    {
        if (usageData != null) return;

        try
        {
            string path = UsageCachePath();
            if (!File.Exists(path)) return;

            var serializer = new JavaScriptSerializer();
            var payload = serializer.DeserializeObject(File.ReadAllText(path)) as Dictionary<string, object>;
            if (payload == null || !payload.ContainsKey("usage")) return;

            var usage = payload["usage"] as Dictionary<string, object>;
            if (usage == null || GetUsageRows(usage).Count == 0) return;

            usageData = usage;
            if (payload.ContainsKey("fetchedAt"))
            {
                double fetchedAt;
                if (TryReadDouble(payload["fetchedAt"], out fetchedAt))
                {
                    if (fetchedAt > 1000000000000d)
                        usageLastFetched = DateTimeOffset.FromUnixTimeMilliseconds((long)fetchedAt).LocalDateTime;
                    else
                        usageLastFetched = DateTimeOffset.FromUnixTimeSeconds((long)fetchedAt).LocalDateTime;
                }
            }
        }
        catch { }
    }

    private void SaveUsageCache(Dictionary<string, object> usage)
    {
        try
        {
            string path = UsageCachePath();
            Directory.CreateDirectory(Path.GetDirectoryName(path));
            var serializer = new JavaScriptSerializer();
            var payload = new Dictionary<string, object>();
            payload["fetchedAt"] = DateTimeOffset.Now.ToUnixTimeMilliseconds();
            payload["usage"] = usage;
            File.WriteAllText(path, serializer.Serialize(payload));
        }
        catch { }
    }

    private bool FetchUsage(bool force)
    {
        try
        {
            if (!force && lastUsageAttempt != DateTime.MinValue && (DateTime.Now - lastUsageAttempt).TotalSeconds < 60)
                return false;

            lastUsageAttempt = DateTime.Now;
            var usage = RequestCodexUsage();
            if (usage == null || GetUsageRows(usage).Count == 0)
                return false;

            usageData = usage;
            usageLastFetched = DateTime.Now;
            SaveUsageCache(usage);
            return true;
        }
        catch
        {
            return false;
        }
    }

    private Dictionary<string, object> RequestCodexUsage()
    {
        string codexCommand = ResolveCodexCommand();
        var proc = new Process();
        proc.StartInfo.FileName = codexCommand;
        proc.StartInfo.Arguments = "app-server";
        proc.StartInfo.UseShellExecute = false;
        proc.StartInfo.RedirectStandardInput = true;
        proc.StartInfo.RedirectStandardOutput = true;
        proc.StartInfo.RedirectStandardError = true;
        proc.StartInfo.CreateNoWindow = true;
        proc.StartInfo.WorkingDirectory = botDir;
        proc.Start();

        try
        {
            SendJsonLine(proc, "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"clientInfo\":{\"name\":\"codex-discord-windows-tray\",\"version\":\"" + EscapeJson(currentVersion) + "\"},\"capabilities\":{\"experimentalApi\":true}}}");
            var initResponse = ReadJsonResponse(proc, 1, 5000);
            if (initResponse == null) return null;

            SendJsonLine(proc, "{\"jsonrpc\":\"2.0\",\"id\":2,\"method\":\"account/rateLimits/read\",\"params\":{}}");
            string response = ReadJsonResponse(proc, 2, 5000);
            if (string.IsNullOrEmpty(response)) return null;

            var serializer = new JavaScriptSerializer();
            var payload = serializer.DeserializeObject(response) as Dictionary<string, object>;
            if (payload == null || !payload.ContainsKey("result")) return null;

            return NormalizeUsage(payload["result"] as Dictionary<string, object>);
        }
        catch
        {
            return null;
        }
        finally
        {
            try { proc.StandardInput.Close(); } catch { }
            try { if (!proc.HasExited) proc.Kill(); } catch { }
            try { proc.Dispose(); } catch { }
        }
    }

    private void SendJsonLine(Process proc, string line)
    {
        proc.StandardInput.WriteLine(line);
        proc.StandardInput.Flush();
    }

    private string ReadJsonLine(Process proc, int timeoutMs)
    {
        DateTime deadline = DateTime.Now.AddMilliseconds(timeoutMs);
        while (DateTime.Now < deadline)
        {
            try
            {
                if (!proc.HasExited && proc.StandardOutput.Peek() >= 0)
                {
                    string line = proc.StandardOutput.ReadLine();
                    if (!string.IsNullOrWhiteSpace(line))
                        return line.Trim();
                }
                else if (proc.HasExited)
                {
                    break;
                }
            }
            catch { break; }
            Thread.Sleep(50);
        }
        return null;
    }

    private string ReadJsonResponse(Process proc, int expectedId, int timeoutMs)
    {
        DateTime deadline = DateTime.Now.AddMilliseconds(timeoutMs);
        while (DateTime.Now < deadline)
        {
            string line = ReadJsonLine(proc, 500);
            if (string.IsNullOrWhiteSpace(line)) continue;
            if (line.Contains("\"id\":" + expectedId) || line.Contains("\"id\": " + expectedId))
                return line;
        }
        return null;
    }

    private Dictionary<string, object> NormalizeUsage(Dictionary<string, object> result)
    {
        if (result == null) return null;

        Dictionary<string, object> primarySnapshot = null;
        if (result.ContainsKey("rateLimitsByLimitId"))
        {
            var snapshots = result["rateLimitsByLimitId"] as Dictionary<string, object>;
            if (snapshots != null && snapshots.ContainsKey("codex"))
            {
                primarySnapshot = snapshots["codex"] as Dictionary<string, object>;
            }
        }

        if (primarySnapshot == null && result.ContainsKey("rateLimits"))
            primarySnapshot = result["rateLimits"] as Dictionary<string, object>;
        if (primarySnapshot == null) return null;

        var primary = ReadWindow(primarySnapshot.ContainsKey("primary") ? primarySnapshot["primary"] : null);
        var secondary = ReadWindow(primarySnapshot.ContainsKey("secondary") ? primarySnapshot["secondary"] : null);
        if (primary == null && secondary == null) return null;

        var bucket = new Dictionary<string, object>();
        bucket["title"] = null;
        if (primary != null) bucket["primary"] = primary;
        if (secondary != null) bucket["secondary"] = secondary;

        var usage = new Dictionary<string, object>();
        if (primarySnapshot.ContainsKey("planType"))
        {
            string planType = primarySnapshot["planType"] as string;
            if (!string.IsNullOrWhiteSpace(planType))
                usage["planType"] = planType;
        }
        usage["buckets"] = new object[] { bucket };
        return usage;
    }

    private Dictionary<string, object> ReadWindow(object value)
    {
        var window = value as Dictionary<string, object>;
        if (window == null) return null;

        double usedPercent;
        if (!TryReadDouble(window.ContainsKey("usedPercent") ? window["usedPercent"] : null, out usedPercent))
            return null;

        var normalized = new Dictionary<string, object>();
        normalized["usedPercent"] = usedPercent;

        double mins;
        if (TryReadDouble(window.ContainsKey("windowDurationMins") ? window["windowDurationMins"] : null, out mins))
            normalized["windowDurationMins"] = mins;

        double resetsAt;
        if (TryReadDouble(window.ContainsKey("resetsAt") ? window["resetsAt"] : null, out resetsAt))
            normalized["resetsAt"] = resetsAt;

        return normalized;
    }

    private bool TryReadDouble(object value, out double number)
    {
        number = 0;
        if (value == null) return false;
        if (value is int) { number = (int)value; return true; }
        if (value is long) { number = (long)value; return true; }
        if (value is float) { number = (float)value; return true; }
        if (value is double) { number = (double)value; return true; }
        if (value is decimal) { number = (double)(decimal)value; return true; }
        return double.TryParse(Convert.ToString(value), out number);
    }

    private string EscapeJson(string text)
    {
        if (string.IsNullOrEmpty(text)) return "";
        return text.Replace("\\", "\\\\").Replace("\"", "\\\"");
    }

    private List<Dictionary<string, object>> GetUsageRows(Dictionary<string, object> usage)
    {
        var rows = new List<Dictionary<string, object>>();
        if (usage == null || !usage.ContainsKey("buckets")) return rows;

        IEnumerable<object> buckets = null;
        if (usage["buckets"] is object[])
            buckets = (object[])usage["buckets"];
        else if (usage["buckets"] is System.Collections.ArrayList)
            buckets = ((System.Collections.ArrayList)usage["buckets"]).ToArray();
        if (buckets == null) return rows;

        foreach (var bucketObj in buckets)
        {
            var bucket = bucketObj as Dictionary<string, object>;
            if (bucket == null) continue;

            object title = bucket.ContainsKey("title") ? bucket["title"] : null;
            var primary = bucket.ContainsKey("primary") ? bucket["primary"] as Dictionary<string, object> : null;
            var secondary = bucket.ContainsKey("secondary") ? bucket["secondary"] as Dictionary<string, object> : null;

            if (primary != null)
            {
                var row = new Dictionary<string, object>();
                row["bucketTitle"] = title;
                row["window"] = primary;
                rows.Add(row);
            }
            if (secondary != null)
            {
                var row = new Dictionary<string, object>();
                row["bucketTitle"] = null;
                row["window"] = secondary;
                rows.Add(row);
            }
        }

        return rows;
    }

    private int UsagePercentLeft(Dictionary<string, object> window)
    {
        double usedPercent;
        if (!TryReadDouble(window.ContainsKey("usedPercent") ? window["usedPercent"] : null, out usedPercent))
            return 0;
        int percentLeft = 100 - (int)Math.Round(usedPercent);
        return Math.Max(0, Math.Min(100, percentLeft));
    }

    private string UsageLabel(Dictionary<string, object> window)
    {
        double mins;
        if (TryReadDouble(window.ContainsKey("windowDurationMins") ? window["windowDurationMins"] : null, out mins))
        {
            if ((int)mins == 300) return L("5-hour limit", "5시간 한도");
            if ((int)mins == 10080) return L("7-day limit", "7일 한도");
            return L(((int)mins) + "-minute limit", ((int)mins) + "분 한도");
        }
        return L("Usage limit", "사용량 한도");
    }

    private string UsageResetText(Dictionary<string, object> window)
    {
        double resetsAt;
        if (!TryReadDouble(window.ContainsKey("resetsAt") ? window["resetsAt"] : null, out resetsAt))
            return "";

        DateTime reset = DateTimeOffset.FromUnixTimeSeconds((long)resetsAt).LocalDateTime;
        DateTime now = DateTime.Now;
        if (reset.Date == now.Date)
        {
            string formatted = reset.ToString("h:mm tt");
            return L("Resets " + formatted, formatted + " 초기화");
        }

        string dateText = reset.ToString("MMM d");
        return L("Resets on " + dateText, dateText + " 초기화");
    }

    private string FetchedLabel()
    {
        if (!usageLastFetched.HasValue) return "";

        TimeSpan ago = DateTime.Now - usageLastFetched.Value;
        if (ago.TotalMinutes < 1)
            return L("Updated just now", "방금 갱신");
        if (ago.TotalHours < 1)
            return L("Updated " + (int)ago.TotalMinutes + "m ago", (int)ago.TotalMinutes + "분 전 갱신");
        return L("Updated " + (int)ago.TotalHours + "h ago", (int)ago.TotalHours + "시간 전 갱신");
    }

    private string RegistryFetchedLabel()
    {
        if (!registryLastFetched.HasValue) return "";

        TimeSpan ago = DateTime.Now - registryLastFetched.Value;
        if (ago.TotalMinutes < 1)
            return "Registry updated just now";
        if (ago.TotalHours < 1)
            return "Registry updated " + (int)ago.TotalMinutes + "m ago";
        return "Registry updated " + (int)ago.TotalHours + "h ago";
    }

    private Color UsageBarColor(int percentLeft)
    {
        if (percentLeft <= 10) return Color.FromArgb(255, 95, 95);
        if (percentLeft <= 30) return Color.FromArgb(255, 186, 73);
        return Color.FromArgb(72, 163, 255);
    }

    private void OpenUsagePage(object sender, EventArgs e)
    {
        try { Process.Start(UsageUrl); } catch { }
    }

    private void OpenOnboardingGuide(object sender, EventArgs e)
    {
        try
        {
            string guidePath = Path.Combine(botDir, "docs", "PROJECT_ONBOARDING.md");
            if (File.Exists(guidePath))
                Process.Start("explorer.exe", QuoteArg(guidePath));
        }
        catch { }
    }

    private void RefreshUsageAsync(bool force)
    {
        ThreadPool.QueueUserWorkItem(_ =>
        {
            bool changed = FetchUsage(force);
            if (controlPanel != null && !controlPanel.IsDisposed)
            {
                try
                {
                    controlPanel.BeginInvoke((MethodInvoker)delegate
                    {
                        if (changed || GetUsageRows(usageData).Count == 0)
                            RebuildControlPanel();
                    });
                }
                catch { }
            }
        });
    }

    private string ResolveNodeCommand()
    {
        string bundledNode = Path.Combine(botDir, "CodexBot.exe");
        if (File.Exists(bundledNode))
            return bundledNode;
        return "node";
    }

    private string QuoteArg(string value)
    {
        if (value == null) return "\"\"";
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }

    private object[] ToObjectArray(object value)
    {
        if (value is object[]) return (object[])value;
        if (value is System.Collections.ArrayList)
            return ((System.Collections.ArrayList)value).ToArray();
        return new object[0];
    }

    private Dictionary<string, object> ToDictionary(object value)
    {
        return value as Dictionary<string, object>;
    }

    private string ReadString(Dictionary<string, object> dict, string key)
    {
        if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return "";
        return Convert.ToString(dict[key]);
    }

    private bool ReadBool(Dictionary<string, object> dict, string key)
    {
        if (dict == null || !dict.ContainsKey(key) || dict[key] == null) return false;
        object value = dict[key];
        if (value is bool) return (bool)value;
        bool parsed;
        return bool.TryParse(Convert.ToString(value), out parsed) && parsed;
    }

    private string GetRuntimeContractFilePath(string projectPath)
    {
        return Path.Combine(projectPath, ".codex-discord", "discord-transport.json");
    }

    private RuntimeContractSettings BuildDefaultRuntimeContractSettings()
    {
        return new RuntimeContractSettings();
    }

    private string ReadRuntimeContractCommandText(object rawValue)
    {
        if (rawValue == null)
            return "";

        if (rawValue is string)
            return Convert.ToString(rawValue).Trim();

        var parts = new List<string>();
        foreach (object entry in ToObjectArray(rawValue))
        {
            string value = Convert.ToString(entry).Trim();
            if (!string.IsNullOrWhiteSpace(value))
                parts.Add(value.Contains(" ") ? "\"" + value.Replace("\"", "\\\"") + "\"" : value);
        }
        return string.Join(" ", parts.ToArray()).Trim();
    }

    private RuntimeContractSettings LoadRuntimeContractSettings(string projectPath)
    {
        var settings = BuildDefaultRuntimeContractSettings();
        if (string.IsNullOrWhiteSpace(projectPath))
            return settings;

        try
        {
            string contractPath = GetRuntimeContractFilePath(projectPath);
            if (!File.Exists(contractPath))
                return settings;

            var serializer = new JavaScriptSerializer();
            var payload = serializer.DeserializeObject(File.ReadAllText(contractPath)) as Dictionary<string, object>;
            if (payload == null)
                return settings;

            if (Convert.ToString(payload.ContainsKey("version") ? payload["version"] : "") != "1")
                return settings;

            settings.Exists = true;
            string rootDir = ReadString(payload, "rootDir");
            string inboxDir = ReadString(payload, "inboxDir");
            string outboxDir = ReadString(payload, "outboxDir");
            settings.RootDir = string.IsNullOrWhiteSpace(rootDir) ? settings.RootDir : rootDir.Trim();
            settings.InboxDir = string.IsNullOrWhiteSpace(inboxDir) ? settings.InboxDir : inboxDir.Trim();
            settings.OutboxDir = string.IsNullOrWhiteSpace(outboxDir) ? settings.OutboxDir : outboxDir.Trim();
            if (payload.ContainsKey("syncCommand"))
                settings.SyncCommandText = ReadRuntimeContractCommandText(payload["syncCommand"]);
        }
        catch { }

        return settings;
    }

    private string NormalizeRuntimeContractSegment(string value, string fallback)
    {
        string normalized = (value ?? "").Trim();
        return string.IsNullOrWhiteSpace(normalized) ? fallback : normalized.Replace('/', Path.DirectorySeparatorChar);
    }

    private string ResolveRuntimeContractPath(string basePath, string value, string fallback)
    {
        string normalized = NormalizeRuntimeContractSegment(value, fallback);
        if (Path.IsPathRooted(normalized))
            return Path.GetFullPath(normalized);
        return Path.GetFullPath(Path.Combine(basePath, normalized));
    }

    private RuntimeContractPreview BuildRuntimeContractPreview(string projectPath, RuntimeContractSettings settings)
    {
        string rootPath = ResolveRuntimeContractPath(projectPath, settings.RootDir, ".codex-discord");
        string inboxRoot = ResolveRuntimeContractPath(rootPath, settings.InboxDir, "inbox");
        string outboxRoot = ResolveRuntimeContractPath(rootPath, settings.OutboxDir, "outbox");

        return new RuntimeContractPreview()
        {
            ContractPath = GetRuntimeContractFilePath(projectPath),
            RootPath = rootPath,
            InboxPendingPath = Path.Combine(inboxRoot, "pending"),
            OutboxPendingPath = Path.Combine(outboxRoot, "pending"),
            OutboxProcessingPath = Path.Combine(outboxRoot, "processing"),
            OutboxSentPath = Path.Combine(outboxRoot, "sent")
        };
    }

    private string BuildRuntimeContractPreviewText(string projectPath, RuntimeContractSettings settings)
    {
        if (string.IsNullOrWhiteSpace(projectPath))
            return "Runtime contract preview: choose a workspace folder first.";

        try
        {
            var preview = BuildRuntimeContractPreview(projectPath, settings);
            var lines = new List<string>();
            lines.Add("Contract file: " + preview.ContractPath);
            lines.Add("Root: " + preview.RootPath);
            lines.Add("Inbox pending: " + preview.InboxPendingPath);
            lines.Add("Outbox pending: " + preview.OutboxPendingPath);
            lines.Add("Outbox processing: " + preview.OutboxProcessingPath);
            lines.Add("Outbox sent: " + preview.OutboxSentPath);
            if (!string.IsNullOrWhiteSpace(settings.SyncCommandText))
                lines.Add("Sync command: " + settings.SyncCommandText.Trim());
            return string.Join(Environment.NewLine, lines.ToArray());
        }
        catch (Exception ex)
        {
            return "Runtime contract preview error: " + ex.Message;
        }
    }

    private bool HasInvalidPathChars(string value)
    {
        return !string.IsNullOrWhiteSpace(value) && value.IndexOfAny(Path.GetInvalidPathChars()) >= 0;
    }

    private string[] SplitRuntimeCommand(string commandText)
    {
        var tokens = new List<string>();
        if (string.IsNullOrWhiteSpace(commandText))
            return tokens.ToArray();

        bool inQuotes = false;
        var current = new System.Text.StringBuilder();
        foreach (char ch in commandText)
        {
            if (ch == '"')
            {
                inQuotes = !inQuotes;
                continue;
            }

            if (char.IsWhiteSpace(ch) && !inQuotes)
            {
                if (current.Length > 0)
                {
                    tokens.Add(current.ToString());
                    current.Clear();
                }
                continue;
            }

            current.Append(ch);
        }

        if (current.Length > 0)
            tokens.Add(current.ToString());

        return tokens
            .FindAll((entry) => !string.IsNullOrWhiteSpace(entry))
            .ConvertAll((entry) => entry.Trim())
            .ToArray();
    }

    private bool ValidateRuntimeContractSettings(string projectPath, RuntimeContractSettings settings, out string error)
    {
        error = "";
        if (string.IsNullOrWhiteSpace(projectPath))
        {
            error = "Choose a workspace folder first.";
            return false;
        }

        if (HasInvalidPathChars(settings.RootDir) || HasInvalidPathChars(settings.InboxDir) || HasInvalidPathChars(settings.OutboxDir))
        {
            error = "Runtime contract paths contain invalid characters.";
            return false;
        }

        if (!string.IsNullOrWhiteSpace(settings.SyncCommandText))
        {
            string[] parts = SplitRuntimeCommand(settings.SyncCommandText);
            if (parts.Length == 0)
            {
                error = "Sync command could not be parsed.";
                return false;
            }
        }

        try
        {
            BuildRuntimeContractPreview(projectPath, settings);
            return true;
        }
        catch (Exception ex)
        {
            error = ex.Message;
            return false;
        }
    }

    private bool SaveRuntimeContractSettings(string projectPath, RuntimeContractSettings settings, out string error)
    {
        if (!ValidateRuntimeContractSettings(projectPath, settings, out error))
            return false;

        try
        {
            var payload = new Dictionary<string, object>();
            payload["version"] = 1;

            string rootDir = NormalizeRuntimeContractSegment(settings.RootDir, ".codex-discord");
            string inboxDir = NormalizeRuntimeContractSegment(settings.InboxDir, "inbox");
            string outboxDir = NormalizeRuntimeContractSegment(settings.OutboxDir, "outbox");
            if (!string.Equals(rootDir, ".codex-discord", StringComparison.OrdinalIgnoreCase))
                payload["rootDir"] = rootDir;
            if (!string.Equals(inboxDir, "inbox", StringComparison.OrdinalIgnoreCase))
                payload["inboxDir"] = inboxDir;
            if (!string.Equals(outboxDir, "outbox", StringComparison.OrdinalIgnoreCase))
                payload["outboxDir"] = outboxDir;

            string[] syncCommand = SplitRuntimeCommand(settings.SyncCommandText);
            if (syncCommand.Length > 0)
                payload["syncCommand"] = syncCommand;

            string contractPath = GetRuntimeContractFilePath(projectPath);
            Directory.CreateDirectory(Path.GetDirectoryName(contractPath));
            var serializer = new JavaScriptSerializer();
            File.WriteAllText(contractPath, serializer.Serialize(payload));
            return true;
        }
        catch (Exception ex)
        {
            error = ex.Message;
            return false;
        }
    }

    private bool DeleteRuntimeContract(string projectPath, out string error)
    {
        error = "";
        if (string.IsNullOrWhiteSpace(projectPath))
        {
            error = "Choose a workspace folder first.";
            return false;
        }

        try
        {
            string contractPath = GetRuntimeContractFilePath(projectPath);
            if (File.Exists(contractPath))
                File.Delete(contractPath);
            return true;
        }
        catch (Exception ex)
        {
            error = ex.Message;
            return false;
        }
    }

    private HashSet<string> LoadHiddenAgentTypes()
    {
        var hidden = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            if (!File.Exists(hiddenAgentsPath))
                return hidden;

            foreach (string line in File.ReadAllLines(hiddenAgentsPath))
            {
                string normalized = (line ?? "").Trim().ToLowerInvariant();
                if (!string.IsNullOrWhiteSpace(normalized))
                    hidden.Add(normalized);
            }
        }
        catch { }

        return hidden;
    }

    private void SaveHiddenAgentTypes()
    {
        try
        {
            if (hiddenAgentTypes == null || hiddenAgentTypes.Count == 0)
            {
                if (File.Exists(hiddenAgentsPath))
                    File.Delete(hiddenAgentsPath);
                return;
            }

            var lines = new List<string>();
            foreach (string type in hiddenAgentTypes)
                lines.Add(type);
            lines.Sort(StringComparer.OrdinalIgnoreCase);
            File.WriteAllLines(hiddenAgentsPath, lines.ToArray());
        }
        catch { }
    }

    private bool IsAgentHidden(string agentType)
    {
        if (string.IsNullOrWhiteSpace(agentType)) return false;
        return hiddenAgentTypes.Contains(agentType.Trim().ToLowerInvariant());
    }

    private void HideAgentType(string agentType)
    {
        if (string.IsNullOrWhiteSpace(agentType)) return;
        if (hiddenAgentTypes.Add(agentType.Trim().ToLowerInvariant()))
            SaveHiddenAgentTypes();
    }

    private List<Dictionary<string, object>> ReadSupportedAgents(bool includeHidden = false)
    {
        var agents = new List<Dictionary<string, object>>();
        if (registrySnapshot == null || !registrySnapshot.ContainsKey("supportedAgents"))
            return agents;

        foreach (object agentObj in ToObjectArray(registrySnapshot["supportedAgents"]))
        {
            var agent = ToDictionary(agentObj);
            if (agent == null)
                continue;

            string type = ReadString(agent, "type");
            if (!includeHidden && IsAgentHidden(type))
                continue;

            agents.Add(agent);
        }

        return agents;
    }

    private Dictionary<string, object> FindSupportedAgent(string agentType)
    {
        if (string.IsNullOrWhiteSpace(agentType))
            return null;

        foreach (var agent in ReadSupportedAgents(true))
        {
            if (string.Equals(ReadString(agent, "type"), agentType, StringComparison.OrdinalIgnoreCase))
                return agent;
        }

        return null;
    }

    private string SupportedAgentLabel(string agentType)
    {
        var agent = FindSupportedAgent(agentType);
        string label = ReadString(agent, "label");
        return string.IsNullOrWhiteSpace(label) ? agentType : label;
    }

    private string SupportedAgentDescription(string agentType)
    {
        var agent = FindSupportedAgent(agentType);
        return ReadString(agent, "description");
    }

    private bool SupportedAgentIsBuiltIn(string agentType)
    {
        var agent = FindSupportedAgent(agentType);
        return ReadBool(agent, "isBuiltIn");
    }

    private string FriendlyAgentMode(string agentType)
    {
        if (string.IsNullOrWhiteSpace(agentType)) return L("Default Work Mode", "기본 작업");
        string catalogLabel = SupportedAgentLabel(agentType);
        if (!string.IsNullOrWhiteSpace(catalogLabel) && !string.Equals(catalogLabel, agentType, StringComparison.OrdinalIgnoreCase))
            return catalogLabel;
        if (agentType == "kiwoom") return "Kiwoom";
        if (agentType == "image-to-video") return "Image to video";
        if (agentType == "used-market-full") return "Used Market";
        if (agentType == "github-ai-review") return "GitHub Review";
        if (agentType == "discord-controller") return "Discord Controller";
        if (agentType == "frontend-ui") return "Frontend UI";
        return agentType;
    }

    private string FriendlyReadinessLabel(string readinessLevel)
    {
        if (readinessLevel == "native-control-plane") return "Native control plane";
        if (readinessLevel == "guided") return "Guided";
        return "Generic";
    }

    private string FriendlyAgentPickerLabel(string agentType)
    {
        if (string.IsNullOrWhiteSpace(agentType))
            return L("Default Work Mode", "기본 작업");
        string catalogLabel = SupportedAgentLabel(agentType);
        if (!string.IsNullOrWhiteSpace(catalogLabel) && !string.Equals(catalogLabel, agentType, StringComparison.OrdinalIgnoreCase))
            return catalogLabel;
        if (agentType == "kiwoom")
            return "Kiwoom";
        if (agentType == "image-to-video")
            return "Image to video";
        if (agentType == "used-market-full")
            return "Used Market";
        if (agentType == "github-ai-review")
            return "GitHub Review";
        if (agentType == "discord-controller")
            return "Discord Controller";
        if (agentType == "frontend-ui")
            return "Frontend UI";
        return agentType;
    }

    private bool IsLegacyModeHiddenFromUi(string agentType)
    {
        if (string.IsNullOrWhiteSpace(agentType))
            return false;
        return string.Equals(agentType, "kiwoom", StringComparison.OrdinalIgnoreCase)
            || string.Equals(agentType, "image-to-video", StringComparison.OrdinalIgnoreCase)
            || string.Equals(agentType, "used-market-full", StringComparison.OrdinalIgnoreCase)
            || string.Equals(agentType, "github-ai-review", StringComparison.OrdinalIgnoreCase)
            || string.Equals(agentType, "discord-controller", StringComparison.OrdinalIgnoreCase)
            || string.Equals(agentType, "frontend-ui", StringComparison.OrdinalIgnoreCase);
    }

    private bool ShouldShowAgentInUi(string agentType)
    {
        if (string.IsNullOrWhiteSpace(agentType))
            return true;
        return false;
    }

    private string BuildSuggestedChannelModeLabel(string selectedAgentType, string recommendedActionType, string recommendedActionAgentType)
    {
        if (recommendedActionType == "clear-agent")
            return "Return to Generic mode";
        if (recommendedActionType == "set-agent" && string.IsNullOrWhiteSpace(selectedAgentType))
            return "Generic is safe now";
        if (recommendedActionType == "set-agent" && !string.IsNullOrWhiteSpace(recommendedActionAgentType))
            return "Switch to " + FriendlyAgentMode(recommendedActionAgentType);
        if (string.IsNullOrWhiteSpace(selectedAgentType))
            return "Keep Generic mode";
        return "Keep current specialized runtime";
    }

    private string BuildSuggestedModeHelpText(string selectedAgentType, string recommendedActionType, string recommendedActionAgentType)
    {
        if (recommendedActionType == "clear-agent")
            return "Recommended Discord mode: clear the specialized runtime and return this channel to Generic.";
        if (recommendedActionType == "set-agent" && string.IsNullOrWhiteSpace(selectedAgentType))
            return "Default work mode is still the safe default here. Only switch to " + FriendlyAgentMode(recommendedActionAgentType) + " if this Discord channel should follow that project-native runtime on purpose.";
        if (recommendedActionType == "set-agent" && !string.IsNullOrWhiteSpace(recommendedActionAgentType))
            return "Recommended Discord mode: switch this channel so Discord follows the stronger workspace runtime signals.";
        if (string.IsNullOrWhiteSpace(selectedAgentType))
            return "Recommended Discord mode: keep Generic. This repo can be used immediately without custom setup.";
        return "Recommended Discord mode: keep the current specialized runtime because it already matches the workspace.";
    }

    private string BuildRecommendedModeTitle(string selectedAgentType, string recommendedActionType, string recommendedActionAgentType)
    {
        if (recommendedActionType == "clear-agent")
            return "Recommended mode now: Generic";
        if (recommendedActionType == "set-agent" && !string.IsNullOrWhiteSpace(recommendedActionAgentType))
            return "Recommended mode now: " + FriendlyAgentMode(recommendedActionAgentType);
        if (string.IsNullOrWhiteSpace(selectedAgentType))
            return "Recommended mode now: Generic";
        return "Recommended mode now: " + FriendlyAgentMode(selectedAgentType);
    }

    private string BuildOperatorActionCallout(string selectedAgentType, string recommendedActionType, string recommendedActionAgentType, string nextAction)
    {
        if (!string.IsNullOrWhiteSpace(nextAction))
            return "Do this now: " + nextAction;
        if (recommendedActionType == "clear-agent")
            return "Do this now: return this channel to Generic so Discord goes back to the standard Codex workspace flow.";
        if (recommendedActionType == "set-agent" && !string.IsNullOrWhiteSpace(recommendedActionAgentType))
            return "Do this now: switch this channel to " + FriendlyAgentMode(recommendedActionAgentType) + " if it should follow that runtime contract.";
        if (string.IsNullOrWhiteSpace(selectedAgentType))
            return "Do this now: keep Generic and start using the workspace from Discord.";
        return "Do this now: keep the current specialized runtime.";
    }

    private bool ModeSelectionMatchesCurrent(string currentMode, string selectedMode)
    {
        return string.Equals(currentMode ?? "", selectedMode ?? "", StringComparison.OrdinalIgnoreCase);
    }

    private string BuildPickerSaveButtonLabel(string currentMode, string selectedMode)
    {
        if (ModeSelectionMatchesCurrent(currentMode, selectedMode))
        {
            if (string.IsNullOrWhiteSpace(selectedMode))
                return "Already Generic";
            return "Already " + FriendlyAgentMode(selectedMode);
        }

        if (string.IsNullOrWhiteSpace(selectedMode))
            return "Clear to Generic";
        return "Switch to " + FriendlyAgentMode(selectedMode);
    }

    private string BuildSuggestedModeButtonLabel(string recommendedActionType, string recommendedActionAgentType)
    {
        if (recommendedActionType == "clear-agent")
            return "Use Generic Now";
        if (recommendedActionType == "set-agent" && !string.IsNullOrWhiteSpace(recommendedActionAgentType))
            return "Use " + FriendlyAgentMode(recommendedActionAgentType);
        return "Apply Suggested Mode";
    }

    private bool RunSuggestedModeAction(string channelId, string recommendedActionType, string recommendedActionAgentType)
    {
        if (recommendedActionType == "clear-agent")
            return RunRegistryAction("clear-agent", "--channel-id", channelId);

        if (recommendedActionType == "set-agent" && !string.IsNullOrWhiteSpace(recommendedActionAgentType))
            return RunRegistryAction("set-agent", "--channel-id", channelId, "--agent-type", recommendedActionAgentType);

        return false;
    }

    private bool IsSessionCurrentlyActive(string sessionStatus)
    {
        string normalizedStatus = (sessionStatus ?? "").Trim().ToLowerInvariant();
        return normalizedStatus == "online" || normalizedStatus == "waiting";
    }

    private string BuildModeSelectionPreview(string currentMode, string selectedMode, string sessionStatus, bool hasStoredSession)
    {
        bool hasActiveTurn = IsSessionCurrentlyActive(sessionStatus);
        if (ModeSelectionMatchesCurrent(currentMode, selectedMode))
        {
            return hasStoredSession
                ? hasActiveTurn
                    ? "No mode change will be saved. The current turn keeps running, and the stored Codex thread stays attached to the current Assigned mode."
                    : "No mode change will be saved. The stored Codex thread stays attached to the current Assigned mode."
                : "No mode change will be saved. This channel will keep its current Assigned mode and no stored Codex thread needs to be reset.";
        }

        if (string.IsNullOrWhiteSpace(selectedMode))
        {
            return hasStoredSession
                ? hasActiveTurn
                    ? "Saving will return this channel to Generic mode and clear the stored Codex thread for the next Discord turn. It does not stop the task that is already running."
                    : "Saving will return this channel to Generic mode and clear the stored Codex thread so the next Discord turn starts fresh."
                : "Saving will return this channel to Generic mode. The next Discord turn will use the standard Codex workspace flow.";
        }

        return hasStoredSession
            ? hasActiveTurn
                ? "Saving will switch this channel to " + FriendlyAgentMode(selectedMode) + " and clear the stored Codex thread for the next Discord turn. It does not stop the task that is already running."
                : "Saving will switch this channel to " + FriendlyAgentMode(selectedMode) + " and clear the stored Codex thread so the next Discord turn starts cleanly in that runtime."
            : "Saving will switch this channel to " + FriendlyAgentMode(selectedMode) + " for the next Discord turn.";
    }

    private string BuildModeChangeConfirmMessage(string currentMode, string selectedMode, string sessionStatus, bool hasStoredSession)
    {
        return "Apply this Assigned mode change now?\n\n" +
            BuildModeSelectionPreview(currentMode, selectedMode, sessionStatus, hasStoredSession);
    }

    private string BuildQuickFixButtonLabel(string recommendedActionType, string recommendedActionAgentType)
    {
        if (recommendedActionType == "clear-agent")
            return "Fix to Generic";
        if (recommendedActionType == "set-agent" && !string.IsNullOrWhiteSpace(recommendedActionAgentType))
            return "Fix to " + FriendlyAgentMode(recommendedActionAgentType);
        return "Apply Suggested Fix";
    }

    private string BuildOperatorStatusPill(string recommendedActionType)
    {
        if (recommendedActionType == "clear-agent")
            return "FIX MODE FIRST";
        if (recommendedActionType == "set-agent")
            return "OPTIONAL MODE UPGRADE";
        return "READY NOW";
    }

    private string BuildOperatorStatusTitle(string selectedAgentType, string readinessLevel, string recommendedActionType, string recommendedActionAgentType)
    {
        if (recommendedActionType == "clear-agent")
            return "Clear specialized mode first";
        if (recommendedActionType == "set-agent" && string.IsNullOrWhiteSpace(selectedAgentType))
            return "Generic is safe; specialized mode is optional";
        if (recommendedActionType == "set-agent")
            return "Channel mode and workspace runtime disagree";
        if (string.IsNullOrWhiteSpace(selectedAgentType))
        {
            if (readinessLevel == "guided")
                return "Generic mode is ready";
            if (readinessLevel == "native-control-plane")
                return "Workspace is ready";
            return "Generic mode is ready";
        }

        return "Selected runtime is ready";
    }

    private string BuildOperatorStatusSummary(string selectedAgentType, string readinessLevel, string recommendedActionType, string nextAction)
    {
        if (!string.IsNullOrWhiteSpace(nextAction))
            return nextAction;
        if (recommendedActionType == "clear-agent")
            return "Return this channel to the default work mode so Discord goes back to the standard Codex workspace flow.";
        if (recommendedActionType == "set-agent")
            return "Keep the current mode only if you intentionally want this channel to ignore the detected runtime fit.";
        if (string.IsNullOrWhiteSpace(selectedAgentType) && readinessLevel == "native-control-plane")
            return "Generic is still safe here, but the repo already looks structured enough for a project-native workflow if you need one.";
        if (string.IsNullOrWhiteSpace(selectedAgentType))
            return "Send a normal Discord message to start using the project now.";
        return "Operators can keep using the current specialized runtime as-is.";
    }

    private string BuildModeAlignmentTitle(string selectedAgentType, string bestMatchType, string recommendedActionType)
    {
        if (recommendedActionType == "clear-agent")
            return "Mismatch: selected runtime has no supporting workspace signals";
        if (recommendedActionType == "set-agent" && string.IsNullOrWhiteSpace(selectedAgentType))
            return "Optional upgrade: workspace signals suggest a specialized runtime";
        if (recommendedActionType == "set-agent")
            return "Mismatch: selected runtime differs from detected workspace fit";
        if (string.IsNullOrWhiteSpace(selectedAgentType))
            return "Good fit: generic mode";
        if (!string.IsNullOrWhiteSpace(bestMatchType) &&
            string.Equals(selectedAgentType, bestMatchType, StringComparison.OrdinalIgnoreCase))
            return "Good fit: selected runtime matches the workspace";
        return "Good fit: selected runtime active";
    }

    private string BuildModeAlignmentSummary(string selectedAgentType, string recommendedActionType, string bestFitSummary)
    {
        if (recommendedActionType == "clear-agent")
            return "This channel is pointed at a specialized runtime, but the registered project does not show matching runtime signals yet.";
        if (recommendedActionType == "set-agent" && string.IsNullOrWhiteSpace(selectedAgentType))
            return "Generic mode is still safe, but this workspace already looks opinionated enough that an agent switch may reduce confusion.";
        if (recommendedActionType == "set-agent")
            return "The channel mode and the strongest workspace signals disagree. Apply the suggested mode if this channel should follow the project's own control plane.";
        if (string.IsNullOrWhiteSpace(bestFitSummary))
            return "No conflicting runtime signals were detected. Operators can keep using the current mode as-is.";
        return bestFitSummary;
    }

    private string[] ReadAgentTypeList(object value)
    {
        var items = ToObjectArray(value);
        var list = new List<string>();
        foreach (object item in items)
        {
            string agentType = (item ?? "").ToString().Trim();
            if (string.IsNullOrWhiteSpace(agentType))
                continue;
            bool exists = false;
            foreach (string existing in list)
            {
                if (string.Equals(existing, agentType, StringComparison.OrdinalIgnoreCase))
                {
                    exists = true;
                    break;
                }
            }
            if (!exists)
                list.Add(agentType);
        }
        return list.ToArray();
    }

    private string BuildAllowedAgentsCsv(object value)
    {
        return string.Join(",", ReadAgentTypeList(value));
    }

    private string[] ParseAgentTypesCsv(string csv)
    {
        if (string.IsNullOrWhiteSpace(csv))
            return new string[0];

        var parts = csv.Split(',');
        var list = new List<string>();
        foreach (string rawPart in parts)
        {
            string part = (rawPart ?? "").Trim();
            if (string.IsNullOrWhiteSpace(part))
                continue;
            bool exists = false;
            foreach (string existing in list)
            {
                if (string.Equals(existing, part, StringComparison.OrdinalIgnoreCase))
                {
                    exists = true;
                    break;
                }
            }
            if (!exists)
                list.Add(part);
        }
        return list.ToArray();
    }

    private string NormalizeAllowedModesCsv(string defaultMode, string csv)
    {
        var values = new List<string>(ParseAgentTypesCsv(csv));
        if (!string.IsNullOrWhiteSpace(defaultMode))
        {
            bool hasDefault = false;
            foreach (string value in values)
            {
                if (string.Equals(value, defaultMode, StringComparison.OrdinalIgnoreCase))
                {
                    hasDefault = true;
                    break;
                }
            }
            if (!hasDefault)
                values.Insert(0, defaultMode);
        }
        return string.Join(",", values.ToArray());
    }

    private string BuildAllowedModesSummary(string defaultMode, string csv)
    {
        var labels = new List<string>();
        foreach (string agentType in ParseAgentTypesCsv(NormalizeAllowedModesCsv(defaultMode, csv)))
        {
            string label = FriendlyAgentPickerLabel(agentType);
            if (!string.IsNullOrWhiteSpace(label))
                labels.Add(label);
        }

        bool useCompactSummary = true;
        if (useCompactSummary)
        {
            if (ParseAgentTypesCsv(csv).Length == 0)
                return L("No extra modes selected.", "추가 모드 없음");

            return L("Available here: ", "선택 가능: ") + string.Join(", ", labels.ToArray());
        }

        if (labels.Count == 0)
            return L("No extra modes selected. This link will stay in the default work mode.", "추가 모드를 고르지 않았습니다. 이 채널은 기본 작업으로 동작합니다.");

        return L("Allowed here: ", "이 채널에서 허용: ") + string.Join(", ", labels.ToArray());
    }

    private string ShowAllowedModesPicker(string currentCsv)
    {
        var form = new Form()
        {
            Text = L("Choose Allowed Modes", "허용 모드 선택"),
            Width = 420,
            Height = 460,
            StartPosition = FormStartPosition.CenterParent,
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false,
            MinimizeBox = false,
            BackColor = BgPanel,
            ForeColor = FgWhite
        };

        var intro = new Label()
        {
            Left = 16,
            Top = 16,
            Width = 372,
            Height = 36,
            Text = L("Pick the extra modes this channel is allowed to switch into. Leave everything unchecked to keep the default work mode only.", "이 채널에서 고를 수 있는 특수 모드를 선택하세요. 전부 비우면 기본 작업만 사용합니다."),
            Font = UiFont(8.4f),
            ForeColor = FgGray,
            BackColor = Color.Transparent
        };
        form.Controls.Add(intro);

        var list = new CheckedListBox()
        {
            Left = 16,
            Top = 62,
            Width = 372,
            Height = 286,
            CheckOnClick = true,
            BorderStyle = BorderStyle.FixedSingle,
            BackColor = BgPanel,
            ForeColor = FgWhite,
            Font = UiFont(9.2f)
        };

        var selected = new HashSet<string>(ParseAgentTypesCsv(currentCsv), StringComparer.OrdinalIgnoreCase);
        foreach (var agent in ReadSupportedAgents())
        {
            string type = ReadString(agent, "type");
            if (string.IsNullOrWhiteSpace(type) || !ShouldShowAgentInUi(type))
                continue;
            int index = list.Items.Add(new ModeChoice(FriendlyAgentPickerLabel(type), type));
            if (selected.Contains(type))
                list.SetItemChecked(index, true);
        }
        form.Controls.Add(list);

        var clearBtn = MakeDarkButton(L("Clear", "비우기"), 16, 364, 88, 32, Color.FromArgb(32, 35, 41), FgWhite);
        clearBtn.Click += (s, e) => {
            for (int index = 0; index < list.Items.Count; index += 1)
                list.SetItemChecked(index, false);
        };
        form.Controls.Add(clearBtn);

        string result = currentCsv ?? "";
        var saveBtn = MakeDarkButton(L("Save", "저장"), 284, 364, 104, 32, AccentBlue, Color.White);
        saveBtn.Click += (s, e) => {
            var values = new List<string>();
            foreach (object item in list.CheckedItems)
            {
                var choice = item as ModeChoice;
                if (choice != null && !string.IsNullOrWhiteSpace(choice.Value))
                    values.Add(choice.Value);
            }
            result = string.Join(",", values.ToArray());
            form.DialogResult = DialogResult.OK;
            form.Close();
        };
        form.Controls.Add(saveBtn);

        var cancelBtn = MakeDarkButton(L("Cancel", "취소"), 172, 364, 100, 32, BgButton, FgWhite);
        cancelBtn.Click += (s, e) => {
            form.DialogResult = DialogResult.Cancel;
            form.Close();
        };
        form.Controls.Add(cancelBtn);

        return form.ShowDialog() == DialogResult.OK ? result : currentCsv;
    }

    private ModeChoice[] BuildModeChoices(IEnumerable<string> allowedTypes = null)
    {
        var choices = new List<ModeChoice>();
        choices.Add(new ModeChoice(FriendlyAgentPickerLabel(""), ""));
        HashSet<string> allowed = null;
        if (allowedTypes != null)
        {
            allowed = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (string value in allowedTypes)
            {
                if (!string.IsNullOrWhiteSpace(value))
                    allowed.Add(value.Trim());
            }
        }

        var supportedAgents = ReadSupportedAgents();
        if (supportedAgents.Count > 0)
        {
            foreach (var agent in supportedAgents)
            {
                string type = ReadString(agent, "type");
                if (string.IsNullOrWhiteSpace(type) || !ShouldShowAgentInUi(type)) continue;
                if (allowed != null && allowed.Count > 0 && !allowed.Contains(type)) continue;
                choices.Add(new ModeChoice(FriendlyAgentPickerLabel(type), type));
            }
            return choices.ToArray();
        }

        if ((allowed == null || allowed.Count == 0 || allowed.Contains("kiwoom")) && ShouldShowAgentInUi("kiwoom"))
            choices.Add(new ModeChoice(FriendlyAgentPickerLabel("kiwoom"), "kiwoom"));
        if ((allowed == null || allowed.Count == 0 || allowed.Contains("image-to-video")) && ShouldShowAgentInUi("image-to-video"))
            choices.Add(new ModeChoice(FriendlyAgentPickerLabel("image-to-video"), "image-to-video"));
        if ((allowed == null || allowed.Count == 0 || allowed.Contains("discord-controller")) && ShouldShowAgentInUi("discord-controller"))
            choices.Add(new ModeChoice(FriendlyAgentPickerLabel("discord-controller"), "discord-controller"));
        if ((allowed == null || allowed.Count == 0 || allowed.Contains("frontend-ui")) && ShouldShowAgentInUi("frontend-ui"))
            choices.Add(new ModeChoice(FriendlyAgentPickerLabel("frontend-ui"), "frontend-ui"));
        return choices.ToArray();
    }

    private List<RegistrationChoice> BuildRegistrationChoices(string defaultGuildId)
    {
        var choices = new List<RegistrationChoice>();
        choices.Add(new RegistrationChoice(L("New link", "새 연결"), "", defaultGuildId ?? "", "", ""));

        if (registrySnapshot == null || !registrySnapshot.ContainsKey("registrations"))
            return choices;

        foreach (object registrationObj in ToObjectArray(registrySnapshot["registrations"]))
        {
            var registration = ToDictionary(registrationObj);
            if (registration == null) continue;

            string channelId = ReadString(registration, "channelId");
            string guildId = ReadString(registration, "guildId");
            string projectPath = ReadString(registration, "projectPath");
            string agentType = ReadString(registration, "selectedAgentType");
            string workspaceDefaultAgentType = ReadString(registration, "workspaceDefaultAgentType");
            string allowedAgentsCsv = BuildAllowedAgentsCsv(registration.ContainsKey("availableAgentTypes") ? registration["availableAgentTypes"] : null);
            string folderName = "";
            try { folderName = Path.GetFileName(projectPath.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)); } catch { }
            if (string.IsNullOrWhiteSpace(folderName)) folderName = projectPath;

            string label = FormatSavedLinkLabel(channelId, folderName);
            choices.Add(new RegistrationChoice(label, channelId, guildId, projectPath, agentType, workspaceDefaultAgentType, allowedAgentsCsv));
        }

        return choices;
    }

    private string FormatSavedLinkLabel(string channelId, string folderName)
    {
        string trimmedFolder = string.IsNullOrWhiteSpace(folderName) ? L("Workspace", "워크스페이스") : folderName.Trim();
        string compactId = CompactChannelId(channelId);
        if (string.IsNullOrWhiteSpace(compactId))
            return trimmedFolder;

        return trimmedFolder + " | " + compactId;
    }

    private string CompactChannelId(string channelId)
    {
        string value = (channelId ?? "").Trim();
        if (string.IsNullOrWhiteSpace(value))
            return "";
        if (value.Length <= 8)
            return value;

        return value.Substring(0, 4) + "..." + value.Substring(value.Length - 4);
    }

    private List<Dictionary<string, object>> ReadRegisteredChannels()
    {
        var registrations = new List<Dictionary<string, object>>();
        if (registrySnapshot == null || !registrySnapshot.ContainsKey("registrations"))
            return registrations;

        foreach (object registrationObj in ToObjectArray(registrySnapshot["registrations"]))
        {
            var registration = ToDictionary(registrationObj);
            if (registration == null) continue;
            registrations.Add(registration);
        }

        registrations.Sort((left, right) => string.Compare(
            ReadString(left, "channelId"),
            ReadString(right, "channelId"),
            StringComparison.OrdinalIgnoreCase
        ));

        return registrations;
    }

    private RegistrationChoice BuildChannelListChoice(Dictionary<string, object> registration)
    {
        string channelId = ReadString(registration, "channelId");
        string guildId = ReadString(registration, "guildId");
        string projectPath = ReadString(registration, "projectPath");
        string agentType = ReadString(registration, "selectedAgentType");
        string workspaceDefaultAgentType = ReadString(registration, "workspaceDefaultAgentType");
        string allowedAgentsCsv = BuildAllowedAgentsCsv(registration.ContainsKey("availableAgentTypes") ? registration["availableAgentTypes"] : null);
        string folderName = "";
        try { folderName = Path.GetFileName(projectPath.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)); } catch { }
        if (string.IsNullOrWhiteSpace(folderName)) folderName = projectPath;

        string modeLabel = string.IsNullOrWhiteSpace(agentType) ? FriendlyAgentMode("") : FriendlyAgentMode(agentType);
        string label = "<#" + channelId + ">  |  " + modeLabel + "  |  " + folderName;
        return new RegistrationChoice(label, channelId, guildId, projectPath, agentType, workspaceDefaultAgentType, allowedAgentsCsv);
    }

    private void SelectModeChoice(ComboBox modeCombo, string modeValue)
    {
        string normalized = modeValue ?? "";
        for (int i = 0; i < modeCombo.Items.Count; i++)
        {
            var choice = modeCombo.Items[i] as ModeChoice;
            if (choice != null && string.Equals(choice.Value ?? "", normalized, StringComparison.OrdinalIgnoreCase))
            {
                modeCombo.SelectedIndex = i;
                return;
            }
        }

        if (modeCombo.Items.Count > 0)
            modeCombo.SelectedIndex = 0;
    }

    private string AgentModeDescription(string agentType)
    {
        if (string.IsNullOrWhiteSpace(agentType))
            return L("Generic: safest default for normal repos, code edits, tests/builds, and first setup work.", "일반: 대부분 저장소에서 가장 안전한 기본값입니다. 코드 수정, 테스트/빌드, 초기 설정 작업에 적합합니다.");
        string customDescription = SupportedAgentDescription(agentType);
        if (!string.IsNullOrWhiteSpace(customDescription))
            return customDescription;
        if (agentType == "kiwoom")
            return "Kiwoom: trading automation workspace with project-native safety and status checks.";
        if (agentType == "image-to-video")
            return "Image-to-video: prompt, asset, browser flow, and final artifact review pipeline.";
        if (agentType == "used-market-full")
            return "Used-market: secondhand price research, comps, watch plans, and recommendations.";
        if (agentType == "github-ai-review")
            return "GitHub AI review: daily AI-agent repository scout and Korean Discord briefing flow.";
        if (agentType == "discord-controller")
            return "Discord controller: this bot, tray dashboard, registry, session routing, and app-server integration.";
        if (agentType == "frontend-ui")
            return "Frontend UI: rendered dashboard/app UI work, layout cleanup, resize checks, and practical UX fixes.";
        return agentType;
    }

    private string AgentModeEffectText(string agentType)
    {
        if (string.IsNullOrWhiteSpace(agentType))
            return "Saving Generic clears a stale specialized mode if this channel had one.";
        return "Saving a different Assigned mode resets only the saved next-turn Codex thread.";
    }

    private string WorkspaceModeLegend()
    {
        return "Assigned mode = Discord channel behavior | Project readiness = repo-side structure";
    }

    private string WorkspaceModeHelp()
    {
        return "Keep these separate: Assigned mode tells Discord what runtime to target, while Project readiness only describes how much local structure the repo already exposes.";
    }

    private string BuildWorkspaceTypeHelp(string readinessLevel)
    {
        if (readinessLevel == "guided")
            return "Project readiness only: Guided means a README or stable commands help Codex. It still uses the normal Generic channel flow.";
        if (readinessLevel == "native-control-plane")
            return "Project readiness only: Native control plane means the repo exposes its own runtime contract, so a specialized channel mode may be worth using.";
        return "Project readiness only: Generic repos work immediately with no project-side Discord integration.";
    }

    private string BuildChannelModePickerHelp(string readinessLevel, string recommendedActionType, string currentMode, string selectedMode, string sessionStatus, bool hasStoredSession)
    {
        if (recommendedActionType == "set-agent")
            return "Picker changes Assigned mode only. Guided and Native control plane are Project readiness states, not picker options.";
        if (recommendedActionType == "clear-agent")
            return "Picker changes Assigned mode only. Guided and Native control plane are Project readiness states, not picker options.";
        if (readinessLevel == "guided")
            return "Picker changes Assigned mode only. Guided describes the repo, not the picker. Leave Generic selected unless the repo later grows a real project-native runtime.";
        if (readinessLevel == "native-control-plane")
            return "Picker changes Assigned mode only. Native control plane describes the repo; extra modes are only for channels that should follow that runtime.";
        return "Picker changes Assigned mode only. Keep Generic for normal repos with no custom runtime.";
    }

    private string WorkspaceRegistryIntro()
    {
        return "This panel links Discord channels to workspace folders and default modes. Use Link Channel here, or use /register and /agent from Discord.";
    }

    private string WorkspaceRegistryQuickStart()
    {
        return "Best for right now: keep Generic for repo tours, edits, tests/builds, or first-file bootstrap work. Switch modes only when the workspace has its own runtime contract.";
    }

    private string ResetNextSessionLabel()
    {
        return L("Reset Next Session", "다음 세션 초기화");
    }

    private string RemoveChannelLabel()
    {
        return L("Remove Channel", "채널 삭제");
    }

    private string DeleteAgentLabel()
    {
        return L("Delete Mode", "모드 삭제");
    }

    private string BuildResetNextSessionPrompt(bool hasActiveRun)
    {
        return hasActiveRun
            ? L(
                "Clear the saved resume thread for the next Discord turn?\n\nThe current running task will keep going.",
                "다음 Discord 작업부터 새 세션으로 시작할까요?\n\n지금 실행 중인 작업은 그대로 계속됩니다."
            )
            : L(
                "Clear the saved resume thread for the next Discord turn?",
                "다음 Discord 작업부터 새 세션으로 시작할까요?"
            );
    }

    private string BuildRemoveChannelPrompt()
    {
        return L(
            "Remove this channel-to-project connection from the desktop registry?",
            "이 채널과 프로젝트 연결을 데스크톱 레지스트리에서 삭제할까요?"
        );
    }

    private string BuildDeleteAgentPrompt(string label, int usageCount, bool isBuiltIn)
    {
        if (usageCount > 0)
        {
            return L(
                (isBuiltIn ? "Delete this built-in agent from the tray?\n\n" : "Delete this custom agent?\n\n") +
                "Any channel using it will return to Generic mode and its next saved Codex session will be reset.\n\nAgent: " + label + "\nAffected channels: " + usageCount,
                (isBuiltIn ? "이 기본 에이전트를 트레이에서 삭제할까요?\n\n" : "이 커스텀 에이전트를 삭제할까요?\n\n") +
                "이 에이전트를 쓰는 채널은 Generic 모드로 돌아가고, 다음에 이어 붙을 저장 세션도 초기화됩니다.\n\n에이전트: " + label + "\n영향받는 채널: " + usageCount
            );
        }

        return L(
            (isBuiltIn ? "Delete this built-in agent from the tray?\n\nAgent: " : "Delete this custom agent?\n\nAgent: ") + label,
            (isBuiltIn ? "이 기본 에이전트를 트레이에서 삭제할까요?\n\n에이전트: " : "이 커스텀 에이전트를 삭제할까요?\n\n에이전트: ") + label
        );
    }

    private string BuildDeleteCustomAgentPrompt(string label, int usageCount)
    {
        return BuildDeleteAgentPrompt(label, usageCount, false);
    }

    private int AddAgentCatalogPanel(int y, int btnWidth)
    {
        object[] supportedAgents = registrySnapshot != null && registrySnapshot.ContainsKey("supportedAgents")
            ? ToObjectArray(registrySnapshot["supportedAgents"])
            : new object[0];
        object[] registrations = registrySnapshot != null && registrySnapshot.ContainsKey("registrations")
            ? ToObjectArray(registrySnapshot["registrations"])
            : new object[0];
        int rowHeight = 72;
        int rowCount = supportedAgents.Length > 0 ? supportedAgents.Length : BuildModeChoices().Length - 1;
        int panelHeight = 370 + rowCount * rowHeight;
        var panel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = panelHeight, BackColor = BgPanel };
        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, panelHeight), 8))
            panel.Region = new Region(path);

        var title = new Label()
        {
            Text = L("Mode Catalog", "모드 카탈로그"),
            Left = 14, Top = 12, Width = btnWidth - 140, Height = 18,
            Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(title);

        var openConnectBtn = MakeDarkButton(L("Open Connect", "연결 탭 열기"), btnWidth - 126, 8, 112, 28, AccentBlue, Color.White);
        openConnectBtn.Click += (s, ev) => {
            activeControlPanelTab = "connect";
            RebuildControlPanel();
        };
        panel.Controls.Add(openConnectBtn);

        var body = new Label()
        {
            Text = L(
                "Use these modes only when the channel should follow that workspace behavior. Assign them from the Connect tab or each channel card.",
                "이 모드들은 채널이 해당 워크스페이스 흐름을 따라야 할 때만 사용하세요. 연결 탭이나 채널 카드에서 바로 지정할 수 있습니다."
            ),
            Left = 14, Top = 34, Width = btnWidth - 28, Height = 32,
            Font = new Font(FontFamily.GenericSansSerif, 8.2f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        body.Visible = false;
        panel.Controls.Add(body);
        body.Visible = false;
        body.Visible = false;

        int ay = 118;
        if (supportedAgents.Length > 0)
        {
            foreach (object agentObj in supportedAgents)
            {
                var agent = ToDictionary(agentObj);
                if (agent == null) continue;
                string type = ReadString(agent, "type");
                string label = ReadString(agent, "label");
                string description = ReadString(agent, "description");
                string promptText = ReadString(agent, "promptText");
                string entrypointHint = ReadString(agent, "entrypointHint");
                bool isBuiltIn = ReadBool(agent, "isBuiltIn");
                int usageCount = 0;
                foreach (object registrationObj in registrations)
                {
                    var registration = ToDictionary(registrationObj);
                    if (registration == null) continue;
                    string selectedAgentType = ReadString(registration, "selectedAgentType");
                    string workspaceDefaultAgentType = ReadString(registration, "workspaceDefaultAgentType");
                    if (string.Equals(selectedAgentType, type, StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(workspaceDefaultAgentType, type, StringComparison.OrdinalIgnoreCase))
                        usageCount++;
                }
                AddAgentCatalogRow(panel, btnWidth, ay, type, label, description, entrypointHint, isBuiltIn, usageCount);
                ay += rowHeight;
            }
        }
        else
        {
            foreach (var choice in BuildModeChoices())
            {
                if (string.IsNullOrWhiteSpace(choice.Value)) continue;
                AddAgentCatalogRow(panel, btnWidth, ay, choice.Value, FriendlyAgentMode(choice.Value), AgentModeDescription(choice.Value), AgentModeDescription(choice.Value), true, 0);
                ay += rowHeight;
            }
        }

        int formTop = 82 + rowCount * rowHeight;

        var formTitle = new Label()
        {
            Text = L("Add Mode Preset", "모드 프리셋 추가"),
            Left = 14, Top = formTop, Width = btnWidth - 28, Height = 18,
            Font = new Font(FontFamily.GenericSansSerif, 9f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(formTitle);

        var formBody = new Label()
        {
            Text = L(
                "Create a new reusable agent. Saving the same type again updates its label and description everywhere.",
                "새 재사용 에이전트를 만듭니다. 같은 type으로 다시 저장하면 이름과 설명이 전체 UI에서 함께 업데이트됩니다."
            ),
            Left = 14, Top = formTop + 22, Width = btnWidth - 28, Height = 34,
            Font = new Font(FontFamily.GenericSansSerif, 8f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        panel.Controls.Add(formBody);

        var typeLabel = new Label()
        {
            Text = L("Mode ID", "모드 ID"),
            Left = 14, Top = formTop + 62, Width = 150, Height = 16,
            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(typeLabel);

        var typeBox = new TextBox()
        {
            Left = 14, Top = formTop + 82, Width = btnWidth - 28, Height = 24,
            BackColor = Color.FromArgb(45, 45, 45),
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = new Font(FontFamily.GenericSansSerif, 9f)
        };
        typeBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "brand-audit");
        };
        panel.Controls.Add(typeBox);

        var labelLabel = new Label()
        {
            Text = L("Mode Name", "모드 이름"),
            Left = 14, Top = formTop + 114, Width = 150, Height = 16,
            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(labelLabel);

        var labelBox = new TextBox()
        {
            Left = 14, Top = formTop + 134, Width = btnWidth - 28, Height = 24,
            BackColor = Color.FromArgb(45, 45, 45),
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = new Font(FontFamily.GenericSansSerif, 9f)
        };
        labelBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, L("Brand Audit", "브랜드 점검"));
        };
        panel.Controls.Add(labelBox);
        int promptTop = formTop + 166;
        int promptHeight = 56;

        #if false
        panel.Controls.Add(new Label()
        {
            Text = L("Mode Prompt", "모드 프롬프트"),
            Left = 16,
            Top = promptTop - 18,
            Width = 140,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var promptBoxLegacy1 = new TextBox()
        {
            Left = 16,
            Top = promptTop,
            Width = btnWidth - 32,
            Height = promptHeight,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(8.8f),
            Multiline = true,
            ScrollBars = ScrollBars.Vertical
        };
        promptBoxLegacy1.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, L("Tell Codex how this mode should behave.", "이 모드에서 Codex가 어떻게 동작해야 하는지 적어주세요."));
        };
        panel.Controls.Add(promptBoxLegacy1);

        panel.Controls.Add(new Label()
        {
            Text = L("Mode Prompt", "모드 프롬프트"),
            Left = 16,
            Top = promptTop - 18,
            Width = 140,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var promptBoxLegacy2 = new TextBox()
        {
            Left = 16,
            Top = promptTop,
            Width = btnWidth - 32,
            Height = promptHeight,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(8.8f),
            Multiline = true,
            ScrollBars = ScrollBars.Vertical
        };
        promptBoxLegacy2.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, L("Tell Codex how this mode should behave.", "이 모드에서 Codex가 어떻게 동작해야 하는지 적어주세요."));
        };
        panel.Controls.Add(promptBoxLegacy2);

        #endif
        var descriptionLabel = new Label()
        {
            Text = L("Mode Description", "모드 설명"),
            Left = 14, Top = formTop + 166, Width = 150, Height = 16,
            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(descriptionLabel);

        var descriptionBox = new TextBox()
        {
            Left = 14, Top = formTop + 186, Width = btnWidth - 28, Height = 24,
            BackColor = Color.FromArgb(45, 45, 45),
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = new Font(FontFamily.GenericSansSerif, 9f)
        };
        descriptionBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, L("Review naming, UX copy, and trust cues.", "이름, UX 카피, 신뢰 포인트를 점검합니다."));
        };
        panel.Controls.Add(descriptionBox);

        var saveAgentBtn = MakeDarkButton(L("Save Mode Preset", "모드 프리셋 저장"), 14, formTop + 224, btnWidth - 28, 34, AccentBlue, Color.White);
        saveAgentBtn.Text = L("Add Mode", "모드 추가");
        saveAgentBtn.Text = L("Add Mode", "모드 추가");
        saveAgentBtn.Text = L("Add Mode", "모드 추가");
        saveAgentBtn.Text = L("Add Mode", "모드 추가");
        saveAgentBtn.Text = L("Add Mode", "모드 추가");
        saveAgentBtn.Click += (s, ev) => {
            string rawType = typeBox.Text.Trim().ToLowerInvariant().Replace(" ", "-").Replace("_", "-");
            string agentLabel = labelBox.Text.Trim();
            string description = descriptionBox.Text.Trim();

            if (string.IsNullOrWhiteSpace(rawType) || string.IsNullOrWhiteSpace(agentLabel) || string.IsNullOrWhiteSpace(description))
            {
                MessageBox.Show(
                    L("Agent type, name, and description are required.", "에이전트 타입, 이름, 설명을 모두 입력하세요."),
                    L("Add Mode Preset", "모드 프리셋 추가"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            if (rawType == "generic")
            {
                MessageBox.Show(
                    L("`generic` is reserved for the default channel mode.", "`generic`은 기본 채널 모드 예약어입니다."),
                    L("Add Mode Preset", "모드 프리셋 추가"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            if (SupportedAgentIsBuiltIn(rawType))
            {
                MessageBox.Show(
                    L("Built-in agent types cannot be overwritten from the tray UI.", "기본 제공 에이전트 타입은 트레이 UI에서 덮어쓸 수 없습니다."),
                    L("Add Mode Preset", "모드 프리셋 추가"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            bool success = RunRegistryAction(
                "upsert-custom-agent",
                "--type", rawType,
                "--label", agentLabel,
                "--description", description
            );

            if (success)
            {
                MessageBox.Show(
                    L("Custom agent saved. Discord still stays Generic-first, but the definition is preserved in the registry.", "사용자 에이전트를 저장했습니다. Discord는 계속 Generic 우선으로 동작하지만 정의는 레지스트리에 보존됩니다."),
                    L("Add Mode Preset", "모드 프리셋 추가"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                typeBox.Text = "";
                labelBox.Text = "";
                descriptionBox.Text = "";
                RebuildControlPanel();
            }
        };
        panel.Controls.Add(saveAgentBtn);

        int builtInCount = 0;
        int customCount = 0;
        foreach (object agentObj in supportedAgents)
        {
            var agent = ToDictionary(agentObj);
            if (agent == null) continue;
            if (ReadBool(agent, "isBuiltIn")) builtInCount++;
            else customCount++;
        }

        title.Text = L("Mode Catalog", "모드 카탈로그");
        title.Left = 16;
        title.Top = 14;
        title.Width = btnWidth - 152;
        title.Height = 22;
        title.Font = UiFont(14f, FontStyle.Bold);

        openConnectBtn.Text = L("Open Connect", "연결 열기");
        openConnectBtn.Left = btnWidth - 132;
        openConnectBtn.Top = 12;
        openConnectBtn.Width = 116;
        openConnectBtn.Height = 30;

        body.Text = L(
            "Use extra modes only when a channel should follow that workspace behavior.",
            "특수 모드는 해당 채널이 그 워크스페이스 동작을 따라야 할 때만 사용하세요."
        );
        body.Left = 16;
        body.Top = 44;
        body.Width = btnWidth - 32;
        body.Height = 18;
        body.Font = UiFont(8.6f);

        var catalogMeta = new Label()
        {
            Text = (builtInCount + customCount) + L(" total", "개 전체") + "  |  "
                + builtInCount + L(" built-in", "개 기본") + "  |  "
                + customCount + L(" custom", "개 커스텀") + "  |  "
                + registrations.Length + L(" linked channel(s)", "개 채널 연결"),
            Left = 16,
            Top = 64,
            Width = btnWidth - 32,
            Height = 14,
            Font = DataFont(8.1f),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        };
        panel.Controls.Add(catalogMeta);

        var catalogDivider = new Label()
        {
            Left = 16,
            Top = 86,
            Width = btnWidth - 32,
            Height = 1,
            BackColor = SepColor
        };
        panel.Controls.Add(catalogDivider);

        var listHeader = new Label()
        {
            Text = L("Type / role / assignment", "타입 / 역할 / 연결"),
            Left = 16,
            Top = 96,
            Width = btnWidth - 32,
            Height = 14,
            Font = DataFont(8.0f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        };
        panel.Controls.Add(listHeader);

        formTop = 110 + rowCount * rowHeight;

        formTitle.Text = L("Add Mode Preset", "모드 프리셋 추가");
        formTitle.Left = 16;
        formTitle.Top = formTop;
        formTitle.Width = btnWidth - 32;
        formTitle.Height = 20;
        formTitle.Font = UiFont(12.8f, FontStyle.Bold);

        formBody.Text = L(
            "Save a reusable agent entry. Reusing the same type updates its name and description everywhere.",
            "재사용 가능한 에이전트를 저장합니다. 같은 타입으로 다시 저장하면 이름과 설명이 전체 화면에 반영됩니다."
        );
        formBody.Left = 16;
        formBody.Top = formTop + 24;
        formBody.Width = btnWidth - 32;
        formBody.Height = 18;
        formBody.Font = UiFont(8.4f);

        typeLabel.Text = L("Mode ID", "모드 ID");
        typeLabel.Left = 16;
        typeLabel.Top = formTop + 58;
        typeLabel.Width = 180;
        typeLabel.Height = 14;
        typeLabel.Font = UiFont(8.2f, FontStyle.Bold);
        typeLabel.ForeColor = FgDimGray;

        labelLabel.Text = L("Mode Name", "모드 이름");
        labelLabel.Left = (btnWidth / 2) + 4;
        labelLabel.Top = formTop + 58;
        labelLabel.Width = 160;
        labelLabel.Height = 14;
        labelLabel.Font = UiFont(8.2f, FontStyle.Bold);
        labelLabel.ForeColor = FgDimGray;

        typeBox.Left = 16;
        typeBox.Top = formTop + 76;
        typeBox.Width = (btnWidth / 2) - 28;
        typeBox.Height = 30;
        typeBox.BackColor = BgDark;
        typeBox.Font = DataFont(9.4f);

        labelBox.Left = (btnWidth / 2) + 4;
        labelBox.Top = formTop + 76;
        labelBox.Width = (btnWidth / 2) - 20;
        labelBox.Height = 30;
        labelBox.BackColor = BgDark;
        labelBox.Font = UiFont(9.6f);

        descriptionLabel.Text = L("Mode Description", "모드 설명");
        descriptionLabel.Left = 16;
        descriptionLabel.Top = formTop + 118;
        descriptionLabel.Width = 180;
        descriptionLabel.Height = 14;
        descriptionLabel.Font = UiFont(8.2f, FontStyle.Bold);
        descriptionLabel.ForeColor = FgDimGray;

        descriptionBox.Left = 16;
        descriptionBox.Top = formTop + 136;
        descriptionBox.Width = btnWidth - 32;
        descriptionBox.Height = 56;
        descriptionBox.BackColor = BgDark;
        descriptionBox.Font = UiFont(9.4f);
        descriptionBox.Multiline = true;

        saveAgentBtn.Text = L("Save Mode Preset", "모드 프리셋 저장");
        saveAgentBtn.Left = btnWidth - 188;
        saveAgentBtn.Top = formTop + 208;
        saveAgentBtn.Width = 172;
        saveAgentBtn.Height = 36;

        var formHint = new Label()
        {
            Text = L("Use short IDs like `brand-audit` or `risk-review`.", "`brand-audit`, `risk-review`처럼 짧은 ID를 쓰세요."),
            Left = 16,
            Top = formTop + 218,
            Width = btnWidth - 220,
            Height = 14,
            Font = UiFont(8.0f),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        };
        panel.Controls.Add(formHint);

        controlPanel.Controls.Add(panel);
        return y + panelHeight + 10;
    }

    private void AddAgentCatalogRow(Panel panel, int btnWidth, int top, string type, string label, string description, string hint, bool isBuiltIn, int usageCount)
    {
        int rightRailWidth = 124;

        var typeLabel = new Label()
        {
            Text = type,
            Left = 14, Top = top, Width = 150, Height = 18,
            Font = new Font(FontFamily.GenericSansSerif, 8.4f, FontStyle.Bold),
            ForeColor = Color.FromArgb(185, 215, 255), BackColor = Color.Transparent
        };
        panel.Controls.Add(typeLabel);

        var labelText = new Label()
        {
            Text = label,
            Left = 170, Top = top, Width = btnWidth - 198 - rightRailWidth, Height = 18,
            Font = new Font(FontFamily.GenericSansSerif, 8.4f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(labelText);

        if (!isBuiltIn)
        {
            var deleteBtn = MakeDarkButton(DeleteAgentLabel(), btnWidth - rightRailWidth - 14, top - 2, rightRailWidth, 24, Color.FromArgb(86, 45, 45), Color.FromArgb(255, 190, 190));
            deleteBtn.Font = new Font(FontFamily.GenericSansSerif, 7.6f, FontStyle.Bold);
            deleteBtn.Left = btnWidth - rightRailWidth - 16;
            deleteBtn.Top = top + 38;
            deleteBtn.Width = rightRailWidth;
            deleteBtn.Height = 22;
            deleteBtn.Click += (s, ev) => {
                var confirm = MessageBox.Show(
                    BuildDeleteCustomAgentPrompt(label, usageCount),
                    DeleteAgentLabel(),
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning
                );
                if (confirm == DialogResult.Yes && RunRegistryAction("delete-custom-agent", "--type", type))
                    RebuildControlPanel();
            };
            panel.Controls.Add(deleteBtn);
        }

        var sourceText = new Label()
        {
            Text = isBuiltIn ? L("Built-in", "기본 제공") : L("Custom", "사용자 추가"),
            Left = btnWidth - rightRailWidth - 14, Top = top + 28, Width = rightRailWidth, Height = 18,
            Font = new Font(FontFamily.GenericSansSerif, 7.8f, FontStyle.Italic),
            ForeColor = isBuiltIn ? FgDimGray : Color.FromArgb(255, 214, 102), BackColor = Color.Transparent,
            TextAlign = ContentAlignment.TopRight
        };
        panel.Controls.Add(sourceText);

        var hintText = new Label()
        {
            Text = string.IsNullOrWhiteSpace(description)
                ? (string.IsNullOrWhiteSpace(hint) ? AgentModeDescription(type) : hint)
                : description,
            Left = 14, Top = top + 24, Width = btnWidth - 42 - rightRailWidth, Height = 40,
            Font = new Font(FontFamily.GenericSansSerif, 7.9f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        panel.Controls.Add(hintText);

        typeLabel.Left = 16;
        typeLabel.Top = top + 2;
        typeLabel.Width = 150;
        typeLabel.Height = 16;
        typeLabel.Font = DataFont(9.0f, FontStyle.Bold);

        labelText.Left = 174;
        labelText.Top = top + 2;
        labelText.Width = btnWidth - 214 - rightRailWidth;
        labelText.Height = 18;
        labelText.Font = UiFont(10.0f, FontStyle.Bold);

        sourceText.Left = btnWidth - rightRailWidth - 16;
        sourceText.Top = top + 20;
        sourceText.Width = rightRailWidth;
        sourceText.Height = 14;
        sourceText.Font = DataFont(7.8f, FontStyle.Bold);

        hintText.Left = 16;
        hintText.Top = top + 26;
        hintText.Width = btnWidth - 48 - rightRailWidth;
        hintText.Height = 26;
        hintText.Font = UiFont(8.2f);
        hintText.AutoEllipsis = true;

        var usageText = new Label()
        {
            Text = usageCount == 1 ? L("1 channel", "1개 채널") : usageCount + L(" channels", "개 채널"),
            Left = btnWidth - rightRailWidth - 16,
            Top = top + 2,
            Width = rightRailWidth,
            Height = 14,
            TextAlign = ContentAlignment.MiddleRight,
            Font = DataFont(8.0f, FontStyle.Bold),
            ForeColor = usageCount > 0 ? AccentGreen : FgDimGray,
            BackColor = Color.Transparent
        };
        panel.Controls.Add(usageText);

        var sep = new Label() { Left = 16, Top = top + 64, Width = btnWidth - 32, Height = 1, BackColor = SepColor };
        panel.Controls.Add(sep);
    }

    private int AddWorkspaceConnectPanel(int y, int btnWidth)
    {
        int panelHeight = 416;
        var panel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = panelHeight, BackColor = BgPanel };
        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, panelHeight), 8))
            panel.Region = new Region(path);

        var title = new Label()
        {
            Text = L("Link Channel", "채널 연결"),
            Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
            Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(title);

        var body = new Label()
        {
            Text = L(
                "Set the Discord channel, project folder, and Assigned mode. Folder or mode changes clear only the saved next-turn Codex thread.",
                "디스코드 채널, 프로젝트 폴더, 지정 모드를 연결합니다. 폴더나 모드를 바꾸면 다음 턴용 저장 스레드만 초기화됩니다."
            ),
            Left = 14, Top = 34, Width = btnWidth - 28, Height = 34,
            Font = new Font(FontFamily.GenericSansSerif, 8.2f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        panel.Controls.Add(body);

        var env = LoadEnv();
        string defaultGuildId = "";
        env.TryGetValue("DISCORD_GUILD_ID", out defaultGuildId);
        string defaultBaseDir = "";
        env.TryGetValue("BASE_PROJECT_DIR", out defaultBaseDir);

        var existingLabel = new Label()
        {
            Text = L("Saved Link", "저장된 연결"),
            Left = 14, Top = 74, Width = 180, Height = 16,
            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(existingLabel);

        var existingCombo = new ComboBox()
        {
            Left = 14, Top = 94, Width = btnWidth - 28, Height = 24,
            DropDownStyle = ComboBoxStyle.DropDownList,
            BackColor = Color.FromArgb(45, 45, 45),
            ForeColor = Color.White,
        };
        foreach (var choice in BuildRegistrationChoices(defaultGuildId))
            existingCombo.Items.Add(choice);
        if (existingCombo.Items.Count > 0)
            existingCombo.SelectedIndex = 0;
        panel.Controls.Add(existingCombo);

        var channelLabel = new Label()
        {
            Text = L("Channel ID", "채널 ID"),
            Left = 14, Top = 130, Width = 150, Height = 16,
            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(channelLabel);

        var guildLabel = new Label()
        {
            Text = L("Guild ID", "서버 ID"),
            Left = 216, Top = 130, Width = 120, Height = 16,
            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(guildLabel);

        var channelBox = new TextBox()
        {
            Left = 14, Top = 150, Width = 190, Height = 24,
            BackColor = Color.FromArgb(45, 45, 45),
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = new Font(FontFamily.GenericSansSerif, 9f)
        };
        channelBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "e.g. 123456789012345678");
        };
        panel.Controls.Add(channelBox);

        var guildBox = new TextBox()
        {
            Left = 216, Top = 150, Width = btnWidth - 230, Height = 24,
            Text = defaultGuildId ?? "",
            BackColor = Color.FromArgb(45, 45, 45),
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = new Font(FontFamily.GenericSansSerif, 9f)
        };
        guildBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "server id");
        };
        panel.Controls.Add(guildBox);

        var folderLabel = new Label()
        {
            Text = L("Workspace Folder", "워크스페이스 폴더"),
            Left = 14, Top = 182, Width = 150, Height = 16,
            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(folderLabel);

        var folderBox = new TextBox()
        {
            Left = 14, Top = 202, Width = btnWidth - 112, Height = 24,
            Text = "",
            BackColor = Color.FromArgb(45, 45, 45),
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = new Font(FontFamily.GenericSansSerif, 9f)
        };
        folderBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, string.IsNullOrWhiteSpace(defaultBaseDir) ? "C:\\Projects\\repo" : defaultBaseDir);
        };
        panel.Controls.Add(folderBox);

        var browseBtn = MakeDarkButton(L("Browse", "찾아보기"), btnWidth - 90, 200, 76, 28, BgButton, FgWhite);
        browseBtn.Click += (s, e) => {
            using (var fbd = new FolderBrowserDialog())
            {
                fbd.Description = L("Select the project folder for this Discord channel", "이 디스코드 채널에 연결할 프로젝트 폴더를 고르세요");
                if (!string.IsNullOrWhiteSpace(folderBox.Text) && Directory.Exists(folderBox.Text))
                    fbd.SelectedPath = folderBox.Text;
                else if (!string.IsNullOrWhiteSpace(defaultBaseDir) && Directory.Exists(defaultBaseDir))
                    fbd.SelectedPath = defaultBaseDir;
                if (fbd.ShowDialog() == DialogResult.OK)
                    folderBox.Text = fbd.SelectedPath;
            }
        };
        panel.Controls.Add(browseBtn);

        var modeLabel = new Label()
        {
            Text = L("Assigned Mode", "지정 모드"),
            Left = 14, Top = 234, Width = 140, Height = 16,
            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(modeLabel);

        var modeCombo = new ComboBox()
        {
            Left = 14, Top = 254, Width = 178, Height = 24,
            DropDownStyle = ComboBoxStyle.DropDownList,
            BackColor = Color.FromArgb(45, 45, 45),
            ForeColor = Color.White,
        };
        foreach (var choice in BuildModeChoices())
            modeCombo.Items.Add(choice);
        if (modeCombo.Items.Count > 0)
            modeCombo.SelectedIndex = 0;
        panel.Controls.Add(modeCombo);

        string allowedModesCsv = "";

        var freshCheck = new CheckBox()
        {
            Text = ResetNextSessionLabel(),
            Left = 204, Top = 232, Width = btnWidth - 218, Height = 18,
            Font = new Font(FontFamily.GenericSansSerif, 7.8f),
            ForeColor = FgGray, BackColor = Color.Transparent,
            Checked = false
        };
        panel.Controls.Add(freshCheck);

        panel.Controls.Add(new Label()
        {
            Text = L("Optional Extra Modes", "선택 가능한 추가 모드"),
            Left = 16, Top = 0, Width = 0, Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray, BackColor = BgPanel
        });
        var allowedBox = new TextBox()
        {
            Left = 0, Top = 0, Width = 0, Height = 0,
            Visible = false,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.0f)
        };
        allowedBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "kiwoom,frontend-ui");
        };
        panel.Controls.Add(allowedBox);
        allowedBox.ReadOnly = true;

        #if false
        var chooseModesBtn = MakeDarkButton(
            L("Choose", "선택"),
            compact ? 16 : btnWidth - 120,
            compact ? allowedFieldTop + 38 : allowedFieldTop,
            compact ? fieldWidth : 104,
            34,
            BgButton,
            FgWhite
        );
        chooseModesBtn.Text = L("Pick Extra Modes", "모드 선택");
        chooseModesBtn.Click += (s, e) => {
            var selectedModeChoice = modeCombo.SelectedItem as ModeChoice;
            string selectedModeValue = selectedModeChoice == null ? "" : selectedModeChoice.Value;
            allowedModesCsv = NormalizeAllowedModesCsv(selectedModeValue, ShowAllowedModesPicker(allowedModesCsv));
            allowedBox.Text = BuildAllowedModesSummary(selectedModeValue, allowedModesCsv);
            modeCombo.Items.Clear();
            foreach (var choice in BuildModeChoices(ParseAgentTypesCsv(allowedModesCsv)))
                modeCombo.Items.Add(choice);
            SelectModeChoice(modeCombo, selectedModeValue);
        };
        panel.Controls.Add(chooseModesBtn);

        var removeBtn = MakeDarkButton(
            L("Remove Link", "연결 삭제"),
            removeLeft,
            removeTop,
            removeWidth,
            34,
            Color.FromArgb(34, 45, 58),
            Color.FromArgb(216, 223, 232)
        );
        removeBtn.Text = L("Remove Link", "연결 삭제");
        removeBtn.Visible = false;
        removeBtn.Enabled = false;
        removeBtn.Click += (s, e) => {
            var selectedRegistration = existingCombo.SelectedItem as RegistrationChoice;
            if (selectedRegistration == null || string.IsNullOrWhiteSpace(selectedRegistration.ChannelId))
                return;

            var confirm = MessageBox.Show(
                L("Remove this saved channel link?\n\nThe Discord channel will stay, but this controller will stop routing it to the workspace.", "저장된 채널 연결을 삭제할까요?\n\n디스코드 채널 자체는 남아 있지만, 이 컨트롤러의 워크스페이스 연결은 제거됩니다."),
                L("Remove Link", "연결 삭제"),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning
            );
            if (confirm != DialogResult.Yes)
                return;

            if (RunRegistryAction("remove-registration", "--channel-id", selectedRegistration.ChannelId))
                RebuildControlPanel();
        };
        panel.Controls.Add(removeBtn);
        #endif
        allowedBox.ReadOnly = true;
        allowedBox.Font = UiFont(8.8f);
        #if false
        int saveLeft = 0;
        int allowedFieldTop = 0;
        int saveWidth = 0;
        int removeLeft = 0;
        int removeTop = 0;
        int removeWidth = 0;

        var chooseModesBtn = MakeDarkButton(L("Choose", "선택"), saveLeft, allowedFieldTop, saveWidth, 30, BgButton, FgWhite);
        chooseModesBtn.Click += (s, e) => {
            var selectedModeChoice = modeCombo.SelectedItem as ModeChoice;
            string selectedModeValue = selectedModeChoice == null ? "" : selectedModeChoice.Value;
            allowedModesCsv = NormalizeAllowedModesCsv(selectedModeValue, ShowAllowedModesPicker(allowedModesCsv));
            allowedBox.Text = BuildAllowedModesSummary(selectedModeValue, allowedModesCsv);
            modeCombo.Items.Clear();
            foreach (var choice in BuildModeChoices(ParseAgentTypesCsv(allowedModesCsv)))
                modeCombo.Items.Add(choice);
            SelectModeChoice(modeCombo, selectedModeValue);
        };
        panel.Controls.Add(chooseModesBtn);

        var removeBtn = MakeDarkButton(L("Remove Link", "연결 삭제"), removeLeft, removeTop, removeWidth, 34, Color.FromArgb(34, 45, 58), Color.FromArgb(216, 223, 232));
        removeBtn.Enabled = false;
        removeBtn.Click += (s, e) => {
            var selectedRegistration = existingCombo.SelectedItem as RegistrationChoice;
            if (selectedRegistration == null || string.IsNullOrWhiteSpace(selectedRegistration.ChannelId))
                return;

            var confirm = MessageBox.Show(
                L("Remove this saved channel link?\n\nThe Discord channel will stay, but this controller will stop routing it to the workspace.", "이 저장된 채널 연결을 삭제할까요?\n\n디스코드 채널 자체는 남아 있지만, 이 컨트롤러의 워크스페이스 연결은 해제됩니다."),
                L("Remove Link", "연결 삭제"),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning
            );
            if (confirm != DialogResult.Yes)
                return;

            if (RunRegistryAction("remove-registration", "--channel-id", selectedRegistration.ChannelId))
                RebuildControlPanel();
        };
        panel.Controls.Add(removeBtn);

        var connectBtn = MakeDarkButton(L("Save Channel Link", "채널 연결 저장"), 204, 252, btnWidth - 218, 32, AccentBlue, Color.White);
        #endif
        var connectBtn = MakeDarkButton("Save Channel Link", 204, 252, btnWidth - 218, 32, AccentBlue, Color.White);
        var modePreviewLabel = new Label()
        {
            Text = "",
            Left = 14, Top = 292, Width = btnWidth - 28, Height = 46,
            Font = new Font(FontFamily.GenericSansSerif, 8f),
            ForeColor = Color.FromArgb(185, 215, 255), BackColor = Color.Transparent
        };
        panel.Controls.Add(modePreviewLabel);

        title.Text = L("Link Channel", "채널 연결");
        title.Left = 16;
        title.Top = 14;
        title.Width = btnWidth - 32;
        title.Height = 22;
        title.Font = UiFont(14f, FontStyle.Bold);

        body.Text = L(
            "Bind one Discord channel to one workspace and one mode. Only the saved next session is reset when the folder or mode changes.",
            "디스코드 채널 하나를 워크스페이스와 모드 하나에 연결합니다. 폴더나 모드를 바꿔도 저장된 다음 세션만 초기화됩니다."
        );
        body.Left = 16;
        body.Top = 42;
        body.Width = btnWidth - 32;
        body.Height = 18;
        body.Font = UiFont(8.8f);

        var titleDivider = new Label()
        {
            Left = 16,
            Top = 68,
            Width = btnWidth - 32,
            Height = 1,
            BackColor = SepColor
        };
        panel.Controls.Add(titleDivider);
        titleDivider.BringToFront();

        var existingRail = new Panel()
        {
            Left = 16,
            Top = 82,
            Width = btnWidth - 32,
            Height = 72,
            BackColor = BgRaised
        };
        using (var path = RoundedRect(new Rectangle(0, 0, existingRail.Width, existingRail.Height), 6))
            existingRail.Region = new Region(path);
        panel.Controls.Remove(existingLabel);
        panel.Controls.Remove(existingCombo);
        existingRail.Controls.Add(existingLabel);
        existingRail.Controls.Add(existingCombo);
        panel.Controls.Add(existingRail);

        existingLabel.Text = L("Registered Channel", "등록된 채널");
        existingLabel.Left = 14;
        existingLabel.Top = 12;
        existingLabel.Width = 180;
        existingLabel.Height = 14;
        existingLabel.Font = UiFont(8.2f, FontStyle.Bold);
        existingLabel.ForeColor = FgDimGray;

        var existingHint = new Label()
        {
            Text = L("Reuse a saved binding as a starting point.", "저장된 연결을 불러와 바로 수정할 수 있습니다."),
            Left = 14,
            Top = 28,
            Width = existingRail.Width - 28,
            Height = 14,
            Font = UiFont(8.2f),
            ForeColor = FgGray,
            BackColor = Color.Transparent
        };
        existingRail.Controls.Add(existingHint);

        existingCombo.Left = 14;
        existingCombo.Top = 44;
        existingCombo.Width = existingRail.Width - 28;
        existingCombo.Height = 26;
        existingCombo.BackColor = BgDark;
        existingCombo.Font = UiFont(9.5f);

        channelLabel.Text = L("Channel ID", "채널 ID");
        channelLabel.Left = 16;
        channelLabel.Top = 172;
        channelLabel.Width = 190;
        channelLabel.Height = 14;
        channelLabel.Font = UiFont(8.2f, FontStyle.Bold);
        channelLabel.ForeColor = FgDimGray;

        guildLabel.Text = L("Guild ID", "서버 ID");
        guildLabel.Left = 224;
        guildLabel.Top = 172;
        guildLabel.Width = 120;
        guildLabel.Height = 14;
        guildLabel.Font = UiFont(8.2f, FontStyle.Bold);
        guildLabel.ForeColor = FgDimGray;

        channelBox.Left = 16;
        channelBox.Top = 190;
        channelBox.Width = 196;
        channelBox.Height = 30;
        channelBox.BackColor = BgDark;
        channelBox.Font = DataFont(9.6f);

        guildBox.Left = 224;
        guildBox.Top = 190;
        guildBox.Width = btnWidth - 240;
        guildBox.Height = 30;
        guildBox.BackColor = BgDark;
        guildBox.Font = DataFont(9.6f);

        folderLabel.Text = L("Workspace Folder", "워크스페이스 폴더");
        folderLabel.Left = 16;
        folderLabel.Top = 232;
        folderLabel.Width = 150;
        folderLabel.Height = 14;
        folderLabel.Font = UiFont(8.2f, FontStyle.Bold);
        folderLabel.ForeColor = FgDimGray;

        folderBox.Left = 16;
        folderBox.Top = 250;
        folderBox.Width = btnWidth - 144;
        folderBox.Height = 30;
        folderBox.BackColor = BgDark;
        folderBox.Font = UiFont(9.8f);

        browseBtn.Text = L("Browse", "찾아보기");
        browseBtn.Left = btnWidth - 120;
        browseBtn.Top = 248;
        browseBtn.Width = 104;
        browseBtn.Height = 34;

        modeLabel.Text = L("Assigned Mode", "지정 모드");
        modeLabel.Left = 16;
        modeLabel.Top = 294;
        modeLabel.Width = 140;
        modeLabel.Height = 14;
        modeLabel.Font = UiFont(8.2f, FontStyle.Bold);
        modeLabel.ForeColor = FgDimGray;

        modeCombo.Left = 16;
        modeCombo.Top = 312;
        modeCombo.Width = 220;
        modeCombo.Height = 28;
        modeCombo.BackColor = BgDark;
        modeCombo.Font = UiFont(9.5f);

        freshCheck.Left = 252;
        freshCheck.Top = 314;
        freshCheck.Width = btnWidth - 268;
        freshCheck.Height = 20;
        freshCheck.Font = UiFont(8.6f);

        connectBtn.Text = L("Save Channel Link", "채널 연결 저장");
        connectBtn.Left = btnWidth - 196;
        connectBtn.Top = 362;
        connectBtn.Width = 180;
        connectBtn.Height = 36;

        modePreviewLabel.Left = 16;
        modePreviewLabel.Top = 350;
        modePreviewLabel.Width = btnWidth - 228;
        modePreviewLabel.Height = 42;
        modePreviewLabel.Font = UiFont(8.4f);

        var actionHint = new Label()
        {
            Text = L("Saving updates the stored channel binding only.", "저장하면 이 채널의 연결 정보만 갱신됩니다."),
            Left = 16,
            Top = 384,
            Width = btnWidth - 228,
            Height = 14,
            Font = UiFont(8.0f),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        };
        panel.Controls.Add(actionHint);

        Action updateModePreview = () => {
            var selectedChoice = modeCombo.SelectedItem as ModeChoice;
            string selectedMode = selectedChoice == null ? "" : selectedChoice.Value;
            modePreviewLabel.Text = AgentModeDescription(selectedMode) + "\n" + AgentModeEffectText(selectedMode);
        };
        modeCombo.SelectedIndexChanged += (s, e) => { updateModePreview(); };

        existingCombo.SelectedIndexChanged += (s, e) => {
            var selectedRegistration = existingCombo.SelectedItem as RegistrationChoice;
            if (selectedRegistration == null) return;
            channelBox.Text = selectedRegistration.ChannelId;
            guildBox.Text = string.IsNullOrWhiteSpace(selectedRegistration.GuildId) ? defaultGuildId ?? "" : selectedRegistration.GuildId;
            folderBox.Text = selectedRegistration.ProjectPath;
            allowedBox.Text = selectedRegistration.AllowedAgentsCsv ?? "";
            modeCombo.Items.Clear();
            foreach (var choice in BuildModeChoices(ParseAgentTypesCsv(selectedRegistration.AllowedAgentsCsv)))
                modeCombo.Items.Add(choice);
            SelectModeChoice(modeCombo, selectedRegistration.WorkspaceDefaultAgentType);
            freshCheck.Checked = false;
            updateModePreview();
        };
        updateModePreview();

        connectBtn.Click += (s, e) => {
            string channelId = channelBox.Text.Trim();
            string guildId = guildBox.Text.Trim();
            string projectPath = folderBox.Text.Trim();

            if (string.IsNullOrWhiteSpace(channelId) || string.IsNullOrWhiteSpace(guildId) || string.IsNullOrWhiteSpace(projectPath))
            {
                MessageBox.Show(L("Channel ID, Guild ID, and Project Folder are required.", "채널 ID, 서버 ID, 프로젝트 폴더를 모두 입력하세요."), L("Connect Workspace", "워크스페이스 연결"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            if (!Directory.Exists(projectPath))
            {
                MessageBox.Show(L("Project Folder does not exist:\n", "프로젝트 폴더가 없습니다:\n") + projectPath, L("Connect Workspace", "워크스페이스 연결"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            var selectedChoice = modeCombo.SelectedItem as ModeChoice;
            string selectedMode = selectedChoice == null ? "" : selectedChoice.Value;
            string allowedAgentsCsv = allowedBox.Text.Trim();
            bool success = RunRegistryAction(
                "connect-workspace",
                "--channel-id", channelId,
                "--guild-id", guildId,
                "--project-path", projectPath,
                "--agent-type", string.IsNullOrWhiteSpace(selectedMode) ? "generic" : selectedMode,
                "--allowed-agents", allowedAgentsCsv,
                "--fresh-session", freshCheck.Checked ? "true" : "false"
            );

            if (success)
            {
                activeControlPanelTab = "channels";
                MessageBox.Show(
                    L("Workspace connected. Send a normal Discord message in that channel to start or resume with this folder and mode.", "연결이 완료되었습니다. 이제 해당 채널에서 일반 메시지를 보내면 이 폴더와 모드로 시작하거나 이어집니다."),
                    L("Connect Workspace", "워크스페이스 연결"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                RebuildControlPanel();
            }
        };
        panel.Controls.Add(connectBtn);

        controlPanel.Controls.Add(panel);
        return y + panelHeight + 10;
    }

    private int AddMinimalAgentCatalogPanel(int y, int btnWidth)
    {
        var supportedAgents = ReadSupportedAgents();
        object[] registrations = registrySnapshot != null && registrySnapshot.ContainsKey("registrations")
            ? ToObjectArray(registrySnapshot["registrations"])
            : new object[0];
        bool compact = btnWidth < 860;
        int rowHeight = compact ? 82 : 56;
        int rowCount = supportedAgents.Count;
        int listHeight = rowCount > 0 ? (rowCount * rowHeight) + 6 : 38;
        int formTop = 64 + listHeight;
        int formFieldTop = formTop + 30;
        int fieldGap = 16;
        int typeFieldWidth = compact ? btnWidth - 32 : (btnWidth - 48) / 2;
        int nameFieldLeft = compact ? 16 : 16 + typeFieldWidth + fieldGap;
        int nameFieldTop = compact ? formFieldTop + 52 : formFieldTop + 18;
        int nameFieldWidth = compact ? btnWidth - 32 : btnWidth - nameFieldLeft - 16;
        int addButtonWidth = compact ? btnWidth - 32 : 148;
        int addButtonLeft = compact ? 16 : btnWidth - 16 - addButtonWidth;
        int promptTop = compact ? nameFieldTop + 52 : formFieldTop + 56;
        int promptHeight = compact ? 68 : 58;
        int addButtonTop = promptTop + promptHeight + 14;
        int panelHeight = addButtonTop + 52;
        var panel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = panelHeight, BackColor = BgPanel };
        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, panelHeight), 8))
            panel.Region = new Region(path);

        var title = new Label()
        {
            Text = L("Modes", "모드"),
            Left = 16, Top = 14, Width = btnWidth - 32, Height = 22,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        panel.Controls.Add(title);

        var body = new Label()
        {
            Text = L("Add or remove mode presets.", "모드 프리셋을 추가하거나 삭제합니다."),
            Left = 16, Top = 40, Width = btnWidth - 32, Height = 16,
            Font = UiFont(8.4f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        panel.Controls.Add(body);
        body.Visible = false;

        panel.Controls.Add(new Label()
        {
            Left = 16,
            Top = 48,
            Width = btnWidth - 32,
            Height = 1,
            BackColor = SepColor
        });

        int ay = 60;
        if (supportedAgents.Count > 0)
        {
            foreach (var agent in supportedAgents)
            {
                string type = ReadString(agent, "type");
                string label = ReadString(agent, "label");
                string description = ReadString(agent, "description");
                string promptText = ReadString(agent, "promptText");
                string entrypointHint = ReadString(agent, "entrypointHint");
                bool isBuiltIn = ReadBool(agent, "isBuiltIn");
                int usageCount = 0;
                foreach (object registrationObj in registrations)
                {
                    var registration = ToDictionary(registrationObj);
                    if (registration == null) continue;
                    string selectedAgentType = ReadString(registration, "selectedAgentType");
                    string workspaceDefaultAgentType = ReadString(registration, "workspaceDefaultAgentType");
                    if (string.Equals(selectedAgentType, type, StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(workspaceDefaultAgentType, type, StringComparison.OrdinalIgnoreCase))
                        usageCount++;
                }
                AddMinimalAgentCatalogRow(panel, btnWidth, ay, type, label, description, promptText, entrypointHint, isBuiltIn, usageCount);
                ay += rowHeight;
            }
        }
        else
        {
            panel.Controls.Add(new Label()
            {
                Text = L("No modes visible. Add a new mode preset below.", "보이는 모드가 없습니다. 아래에서 새 모드 프리셋을 추가하세요."),
                Left = 16,
                Top = ay + 6,
                Width = btnWidth - 32,
                Height = 18,
                Font = UiFont(8.6f),
                ForeColor = FgGray,
                BackColor = Color.Transparent
            });
        }

        panel.Controls.Add(new Label()
        {
            Text = L("Add Mode Preset", "모드 프리셋 추가"),
            Left = 16, Top = formTop, Width = btnWidth - 32, Height = 18,
            Font = UiFont(11.5f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        });
        ((Label)panel.Controls[panel.Controls.Count - 1]).Text = L("Add Mode", "모드 추가");

        panel.Controls.Add(new Label()
        {
            Text = L("Type", "타입"),
            Left = 16, Top = formFieldTop, Width = 120, Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        });

        panel.Controls.Add(new Label()
        {
            Text = L("Name", "이름"),
            Left = nameFieldLeft, Top = compact ? nameFieldTop - 18 : formFieldTop, Width = 120, Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        });

        var typeBox = new TextBox()
        {
            Left = 16, Top = formFieldTop + 18, Width = typeFieldWidth, Height = 32,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.4f)
        };
        typeBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "brand-audit");
        };
        panel.Controls.Add(typeBox);

        var labelBox = new TextBox()
        {
            Left = nameFieldLeft, Top = nameFieldTop, Width = nameFieldWidth, Height = 32,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(9.6f)
        };
        labelBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, L("Brand Audit", "브랜드 점검"));
        };
        panel.Controls.Add(labelBox);

        panel.Controls.Add(new Label()
        {
            Text = L("Mode Prompt", "모드 프롬프트"),
            Left = 16,
            Top = promptTop - 18,
            Width = 140,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var promptBox = new TextBox()
        {
            Left = 16,
            Top = promptTop,
            Width = btnWidth - 32,
            Height = promptHeight,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(8.8f),
            Multiline = true,
            ScrollBars = ScrollBars.Vertical
        };
        promptBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, L("Tell Codex how this mode should behave.", "이 모드에서 Codex가 어떻게 동작해야 하는지 적어주세요."));
        };
        panel.Controls.Add(promptBox);

        var saveAgentBtn = MakeDarkButton(L("Add Mode Preset", "모드 프리셋 추가"), addButtonLeft, addButtonTop, addButtonWidth, 34, AccentBlue, Color.White);
        saveAgentBtn.Click += (s, ev) => {
            string rawType = typeBox.Text.Trim().ToLowerInvariant().Replace(" ", "-").Replace("_", "-");
            string agentLabel = labelBox.Text.Trim();
            string promptText = promptBox.Text.Trim();
            string description = string.IsNullOrWhiteSpace(promptText)
                ? agentLabel
                : promptText.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)[0].Trim();

            if (string.IsNullOrWhiteSpace(rawType) || string.IsNullOrWhiteSpace(agentLabel))
            {
                MessageBox.Show(
                    L("Type and name are required.", "타입과 이름을 입력하세요."),
                    L("Add Mode Preset", "모드 프리셋 추가"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            if (rawType == "generic")
            {
                MessageBox.Show(
                    L("`generic` is reserved for the default channel mode.", "`generic`은 기본 채널 모드로 예약되어 있습니다."),
                    L("Add Mode Preset", "모드 프리셋 추가"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            if (SupportedAgentIsBuiltIn(rawType))
            {
                MessageBox.Show(
                    L("Built-in agent types cannot be overwritten from the tray UI.", "기본 에이전트 타입은 트레이 UI에서 덮어쓸 수 없습니다."),
                    L("Add Mode Preset", "모드 프리셋 추가"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            if (RunRegistryAction(
                "upsert-custom-agent",
                "--type", rawType,
                "--label", agentLabel,
                "--description", description,
                "--prompt", promptText
            ))
            {
                typeBox.Text = "";
                labelBox.Text = "";
                promptBox.Text = "";
                RebuildControlPanel();
            }
        };
        panel.Controls.Add(saveAgentBtn);
        saveAgentBtn.Text = L("Add Mode", "모드 추가");

        controlPanel.Controls.Add(panel);
        return y + panelHeight + 10;
    }

    private void AddMinimalAgentCatalogRow(Panel panel, int btnWidth, int top, string type, string label, string description, string promptText, string hint, bool isBuiltIn, int usageCount)
    {
        bool compact = btnWidth < 860;
        int actionWidth = compact ? 104 : 116;
        int contentLeft = compact ? 16 : 174;
        int contentWidth = compact
            ? btnWidth - contentLeft - actionWidth - 28
            : btnWidth - contentLeft - actionWidth - 32;
        int actionLeft = btnWidth - actionWidth - 16;
        int editTop = compact ? top + 30 : top + 18;
        int deleteTop = compact ? top + 56 : top + 18;
        int usageTop = compact ? top + 4 : top + 2;

        panel.Controls.Add(new Label()
        {
            Text = type,
            Left = 16, Top = top + 2, Width = compact ? 160 : 150, Height = 16,
            Font = DataFont(8.8f, FontStyle.Bold),
            ForeColor = Color.FromArgb(185, 215, 255), BackColor = Color.Transparent
        });

        panel.Controls.Add(new Label()
        {
            Text = label,
            Left = contentLeft, Top = compact ? top + 24 : top, Width = contentWidth, Height = 18,
            Font = UiFont(9.8f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent,
            AutoEllipsis = true
        });

        panel.Controls.Add(new Label()
        {
            Text = usageCount == 1 ? L("1 channel", "1개 채널") : usageCount + L(" channels", "개 채널"),
            Left = actionLeft,
            Top = usageTop,
            Width = actionWidth,
            Height = 14,
            TextAlign = ContentAlignment.MiddleRight,
            Font = DataFont(8.0f, FontStyle.Bold),
            ForeColor = usageCount > 0 ? AccentGreen : FgDimGray,
            BackColor = Color.Transparent
        });

        panel.Controls.Add(new Label()
        {
            Text = string.IsNullOrWhiteSpace(description)
                ? (string.IsNullOrWhiteSpace(hint) ? AgentModeDescription(type) : hint)
                : description,
            Left = contentLeft, Top = compact ? top + 46 : top + 22, Width = contentWidth, Height = compact ? 30 : 18,
            Font = UiFont(8.2f),
            ForeColor = FgGray, BackColor = Color.Transparent,
            AutoEllipsis = true
        });

        var editBtn = MakeDarkButton(L("Edit", "편집"), actionLeft, editTop, compact ? actionWidth : 52, 24, Color.FromArgb(32, 35, 41), FgWhite);
        editBtn.Font = UiFont(7.8f, FontStyle.Bold);
        editBtn.Click += (s, ev) => {
            if (OpenModeEditorDialog(type, label, description, promptText, isBuiltIn))
                RebuildControlPanel();
        };
        panel.Controls.Add(editBtn);

        int deleteWidth = compact ? actionWidth : 58;
        int deleteLeft = compact ? actionLeft : actionLeft + 58;
        var deleteBtn = MakeDarkButton(DeleteAgentLabel(), deleteLeft, deleteTop, deleteWidth, 24, BtnStop, DangerText);
        deleteBtn.Font = UiFont(7.8f, FontStyle.Bold);
        deleteBtn.Click += (s, ev) => {
            var confirm = MessageBox.Show(
                BuildDeleteAgentPrompt(label, usageCount, isBuiltIn),
                DeleteAgentLabel(),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning
            );
            if (confirm != DialogResult.Yes)
                return;

            bool success = isBuiltIn
                ? RunRegistryAction("clear-agent-type", "--agent-type", type)
                : RunRegistryAction("delete-custom-agent", "--type", type);

            if (!success)
                return;

            if (isBuiltIn)
                HideAgentType(type);

            RebuildControlPanel();
        };
        panel.Controls.Add(deleteBtn);

        panel.Controls.Add(new Label() { Left = 16, Top = compact ? top + 72 : top + 48, Width = btnWidth - 32, Height = 1, BackColor = SepColor });
    }

    private void AddMinimalProjectCommandRow(Panel panel, int btnWidth, int top, RegistrationChoice registration, Dictionary<string, object> command)
    {
        bool compact = btnWidth < 860;
        int actionWidth = 88;
        int actionLeft = btnWidth - actionWidth - 16;
        int contentLeft = 16;
        int contentWidth = btnWidth - actionWidth - 46;
        int runTop = top + 8;
        int editTop = top + 34;
        int deleteTop = top + 60;

        string commandId = ReadString(command, "id");
        string label = ReadString(command, "label");
        string description = DescribeProjectCommand(command);
        int fieldCount = ToObjectArray(command.ContainsKey("fields") ? command["fields"] : null).Length;

        panel.Controls.Add(new Label()
        {
            Text = commandId,
            Left = contentLeft,
            Top = top + 2,
            Width = contentWidth,
            Height = 16,
            Font = DataFont(8.8f, FontStyle.Bold),
            ForeColor = Color.FromArgb(185, 215, 255),
            BackColor = Color.Transparent,
            AutoEllipsis = true
        });

        panel.Controls.Add(new Label()
        {
            Text = string.IsNullOrWhiteSpace(label) ? commandId : label,
            Left = contentLeft,
            Top = top + 22,
            Width = contentWidth,
            Height = 18,
            Font = UiFont(9.6f, FontStyle.Bold),
            ForeColor = FgWhite,
            BackColor = Color.Transparent,
            AutoEllipsis = true
        });

        panel.Controls.Add(new Label()
        {
            Text = string.IsNullOrWhiteSpace(description)
                ? (fieldCount == 1 ? L("1 input field", "입력 필드 1개") : fieldCount + L(" input fields", "개 입력 필드"))
                : description,
            Left = contentLeft,
            Top = compact ? top + 44 : top + 42,
            Width = contentWidth,
            Height = compact ? 28 : 18,
            Font = UiFont(8.2f),
            ForeColor = FgGray,
            BackColor = Color.Transparent,
            AutoEllipsis = true
        });

        var runBtn = MakeDarkButton(L("Run", "실행"), actionLeft, runTop, actionWidth, 22, AccentBlue, Color.White);
        runBtn.Font = UiFont(7.8f, FontStyle.Bold);
        runBtn.Click += (s, e) => { OpenProjectCommandRunDialog(registration, command); };
        panel.Controls.Add(runBtn);

        var editBtn = MakeDarkButton(L("Edit", "편집"), actionLeft, editTop, actionWidth, 22, Color.FromArgb(32, 35, 41), FgWhite);
        editBtn.Font = UiFont(7.8f, FontStyle.Bold);
        editBtn.Click += (s, e) => {
            if (OpenProjectCommandEditorDialog(registration, command))
                RebuildControlPanel();
        };
        panel.Controls.Add(editBtn);

        var deleteBtn = MakeDarkButton(L("Delete", "삭제"), actionLeft, deleteTop, actionWidth, 22, BtnStop, DangerText);
        deleteBtn.Font = UiFont(7.8f, FontStyle.Bold);
        deleteBtn.Click += (s, e) => {
            var confirm = MessageBox.Show(
                L("Delete this project command?\n\nThe workspace will stop exposing it immediately.", "이 프로젝트 명령을 삭제할까요?\n\n워크스페이스에서 즉시 보이지 않게 됩니다."),
                L("Delete Command", "명령 삭제"),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning
            );
            if (confirm == DialogResult.Yes && RunRegistryAction("commands-delete", "--channel-id", registration.ChannelId, "--id", commandId))
                RebuildControlPanel();
        };
        panel.Controls.Add(deleteBtn);

        panel.Controls.Add(new Label() { Left = 16, Top = top + 88, Width = btnWidth - 32, Height = 1, BackColor = SepColor });
    }

    private Dictionary<string, object> BuildProjectCommandFieldTemplate(string name, string type, bool required, string description, params string[] options)
    {
        var field = new Dictionary<string, object>();
        field["name"] = name;
        field["type"] = type;
        field["required"] = required;
        if (!string.IsNullOrWhiteSpace(description))
            field["description"] = description;
        if (options != null && options.Length > 0)
            field["options"] = options;
        return field;
    }

    private Dictionary<string, object> BuildProjectCommandTemplate(string id, string label, string description, params Dictionary<string, object>[] fields)
    {
        var command = new Dictionary<string, object>();
        command["id"] = id;
        command["label"] = label;
        if (!string.IsNullOrWhiteSpace(description))
            command["description"] = description;
        command["fields"] = fields ?? new Dictionary<string, object>[0];
        return command;
    }

    private List<Dictionary<string, object>> BuildStarterProjectCommandTemplates()
    {
        return new List<Dictionary<string, object>>()
        {
            BuildProjectCommandTemplate(
                "runtime.status",
                "Runtime Status",
                "Ask the project runtime for its current health, worker, or queue status.",
                new Dictionary<string, object>[0]
            ),
            BuildProjectCommandTemplate(
                "build.run",
                "Build Run",
                "Kick off a project build with optional target and clean flags.",
                BuildProjectCommandFieldTemplate("target", "string", false, "Build profile, package, or script name"),
                BuildProjectCommandFieldTemplate("clean", "boolean", false, "Run a clean build first")
            ),
            BuildProjectCommandTemplate(
                "watch.add",
                "Watch Add",
                "Create a reusable watch rule for alerts, market checks, or saved searches.",
                BuildProjectCommandFieldTemplate("query", "string", true, "Keyword, ticker, or search text"),
                BuildProjectCommandFieldTemplate("category", "choice", false, "Pick a watch bucket", "general", "gpu", "cpu", "market"),
                BuildProjectCommandFieldTemplate("maxPrice", "number", false, "Optional upper price limit")
            )
        };
    }

    private string DescribeProjectCommand(Dictionary<string, object> command)
    {
        if (command == null)
            return "";

        string description = ReadString(command, "description");
        if (!string.IsNullOrWhiteSpace(description))
            return description;

        int fieldCount = ToObjectArray(command.ContainsKey("fields") ? command["fields"] : null).Length;
        if (fieldCount <= 0)
            return L("Runs with no input fields.", "입력 필드 없이 바로 실행됩니다.");
        if (fieldCount == 1)
            return L("1 input field", "입력 필드 1개");
        return fieldCount + L(" input fields", "개의 입력 필드");
    }

    private void AddStarterProjectCommandRow(Panel panel, int btnWidth, int top, RegistrationChoice registration, Dictionary<string, object> command)
    {
        int actionWidth = 108;
        int actionLeft = btnWidth - actionWidth - 16;
        int contentLeft = 16;
        int contentWidth = btnWidth - actionWidth - 46;

        string commandId = ReadString(command, "id");
        string label = ReadString(command, "label");
        string description = DescribeProjectCommand(command);

        panel.Controls.Add(new Label()
        {
            Text = commandId,
            Left = contentLeft,
            Top = top + 2,
            Width = contentWidth,
            Height = 16,
            Font = DataFont(8.8f, FontStyle.Bold),
            ForeColor = Color.FromArgb(185, 215, 255),
            BackColor = Color.Transparent,
            AutoEllipsis = true
        });

        panel.Controls.Add(new Label()
        {
            Text = string.IsNullOrWhiteSpace(label) ? commandId : label,
            Left = contentLeft,
            Top = top + 22,
            Width = contentWidth,
            Height = 18,
            Font = UiFont(9.6f, FontStyle.Bold),
            ForeColor = FgWhite,
            BackColor = Color.Transparent,
            AutoEllipsis = true
        });

        panel.Controls.Add(new Label()
        {
            Text = description,
            Left = contentLeft,
            Top = top + 44,
            Width = contentWidth,
            Height = 30,
            Font = UiFont(8.2f),
            ForeColor = FgGray,
            BackColor = Color.Transparent
        });

        var useBtn = MakeDarkButton(L("Use Template", "템플릿 사용"), actionLeft, top + 22, actionWidth, 28, Color.FromArgb(32, 35, 41), FgWhite);
        useBtn.Font = UiFont(7.8f, FontStyle.Bold);
        useBtn.Click += (s, e) => {
            if (OpenProjectCommandEditorDialog(registration, command, true))
                RebuildControlPanel();
        };
        panel.Controls.Add(useBtn);

        panel.Controls.Add(new Label()
        {
            Text = L("Prefills the editor so you can rename or trim fields before saving.", "에디터를 미리 채워주고, 저장 전에 ID나 필드를 다듬을 수 있습니다."),
            Left = actionLeft - 10,
            Top = top + 54,
            Width = actionWidth + 10,
            Height = 24,
            Font = UiFont(7.3f),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent,
            TextAlign = ContentAlignment.TopRight
        });

        panel.Controls.Add(new Label() { Left = 16, Top = top + 84, Width = btnWidth - 32, Height = 1, BackColor = SepColor });
    }

    private int AddMinimalCommandCatalogPanel(int y, int btnWidth)
    {
        var registrationChoices = new List<RegistrationChoice>();
        foreach (var choice in BuildRegistrationChoices(""))
        {
            if (!string.IsNullOrWhiteSpace(choice.ChannelId))
                registrationChoices.Add(choice);
        }

        RegistrationChoice selectedRegistration = null;
        foreach (var choice in registrationChoices)
        {
            if (string.Equals(choice.ChannelId, selectedRegistryChannelId, StringComparison.OrdinalIgnoreCase))
            {
                selectedRegistration = choice;
                break;
            }
        }
        if (selectedRegistration == null && registrationChoices.Count > 0)
        {
            selectedRegistration = registrationChoices[0];
            selectedRegistryChannelId = selectedRegistration.ChannelId;
        }

        Dictionary<string, object> payload = selectedRegistration == null ? null : LoadProjectCommandsPayload(selectedRegistration.ChannelId);
        Dictionary<string, object> manifest = payload == null ? null : ToDictionary(payload.ContainsKey("manifest") ? payload["manifest"] : null);
        object[] commands = manifest == null ? new object[0] : ToObjectArray(manifest.ContainsKey("commands") ? manifest["commands"] : null);
        List<Dictionary<string, object>> starterTemplates = BuildStarterProjectCommandTemplates();
        int rowHeight = 90;
        int starterRowHeight = 86;
        int commandsListHeight = commands.Length == 0 ? 40 : commands.Length * rowHeight;
        int starterListHeight = starterTemplates.Count * starterRowHeight;
        int panelHeight = selectedRegistration == null ? 220 : 362 + starterListHeight + commandsListHeight;

        var panel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = panelHeight, BackColor = BgPanel };
        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, panelHeight), 8))
            panel.Region = new Region(path);

        panel.Controls.Add(new Label()
        {
            Text = L("Commands", "명령"),
            Left = 16, Top = 14, Width = btnWidth - 32, Height = 22,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        });

        panel.Controls.Add(new Label()
        {
            Text = L("Add project commands and run them without raw JSON.", "프로젝트 명령을 추가하고 raw JSON 없이 실행합니다."),
            Left = 16, Top = 40, Width = btnWidth - 32, Height = 16,
            Font = UiFont(8.4f),
            ForeColor = FgGray, BackColor = Color.Transparent
        });

        panel.Controls.Add(new Label() { Left = 16, Top = 62, Width = btnWidth - 32, Height = 1, BackColor = SepColor });

        panel.Controls.Add(new Label()
        {
            Text = L("Registered Channel", "등록된 채널"),
            Left = 16, Top = 78, Width = 180, Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        });

        var existingCombo = new ComboBox()
        {
            Left = 16, Top = 96, Width = btnWidth - 32, Height = 30,
            DropDownStyle = ComboBoxStyle.DropDownList,
            BackColor = BgDark,
            ForeColor = Color.White,
            Font = UiFont(9.4f)
        };
        foreach (var choice in registrationChoices)
            existingCombo.Items.Add(choice);
        if (selectedRegistration != null)
        {
            for (int i = 0; i < existingCombo.Items.Count; i++)
            {
                var choice = existingCombo.Items[i] as RegistrationChoice;
                if (choice != null && string.Equals(choice.ChannelId, selectedRegistration.ChannelId, StringComparison.OrdinalIgnoreCase))
                {
                    existingCombo.SelectedIndex = i;
                    break;
                }
            }
        }
        existingCombo.SelectedIndexChanged += (s, e) => {
            var choice = existingCombo.SelectedItem as RegistrationChoice;
            selectedRegistryChannelId = choice == null ? "" : choice.ChannelId;
            RebuildControlPanel();
        };
        panel.Controls.Add(existingCombo);

        if (selectedRegistration == null)
        {
            panel.Controls.Add(new Label()
            {
                Text = L("Register a workspace first, then come back here to add commands.", "먼저 워크스페이스를 연결한 뒤 여기서 명령을 추가하세요."),
                Left = 16,
                Top = 144,
                Width = btnWidth - 32,
                Height = 18,
                Font = UiFont(8.6f),
                ForeColor = FgGray,
                BackColor = Color.Transparent
            });

            var openConnectBtn = MakeDarkButton(L("Open Connect", "연결 열기"), btnWidth - 128, panelHeight - 48, 112, 32, AccentBlue, Color.White);
            openConnectBtn.Click += (s, e) => {
                activeControlPanelTab = "connect";
                RebuildControlPanel();
            };
            panel.Controls.Add(openConnectBtn);
            controlPanel.Controls.Add(panel);
            return y + panelHeight + 10;
        }

        panel.Controls.Add(new Label()
        {
            Text = selectedRegistration.ProjectPath,
            Left = 16,
            Top = 136,
            Width = btnWidth - 32,
            Height = 16,
            Font = DataFont(8.4f, FontStyle.Bold),
            ForeColor = Color.FromArgb(185, 215, 255),
            BackColor = Color.Transparent,
            AutoEllipsis = true
        });

        panel.Controls.Add(new Label()
        {
            Text = L("Commands live in `.codex-discord\\\\commands.json`. Running one sends a fixed `command` payload and waits for a `result` back from the project.", "명령은 `.codex-discord\\\\commands.json`에 저장됩니다. 실행하면 고정 `command` payload가 전달되고 프로젝트의 `result` 응답을 기다립니다."),
            Left = 16,
            Top = 156,
            Width = btnWidth - 32,
            Height = 32,
            Font = UiFont(8.0f),
            ForeColor = FgGray,
            BackColor = Color.Transparent
        });

        int starterTop = 194;
        panel.Controls.Add(new Label()
        {
            Text = L("Starter Templates", "기본 템플릿"),
            Left = 16,
            Top = starterTop,
            Width = btnWidth - 32,
            Height = 16,
            Font = UiFont(8.8f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        panel.Controls.Add(new Label()
        {
            Text = L("Pick one to avoid starting from a blank command. You can still rename the id or delete fields before saving.", "빈 명령부터 만들지 않도록 먼저 시작점을 보여줍니다. 저장 전에 ID를 바꾸거나 필드를 지워도 됩니다."),
            Left = 16,
            Top = starterTop + 18,
            Width = btnWidth - 32,
            Height = 32,
            Font = UiFont(8.0f),
            ForeColor = FgGray,
            BackColor = Color.Transparent
        });

        int starterRowTop = starterTop + 54;
        foreach (Dictionary<string, object> template in starterTemplates)
        {
            AddStarterProjectCommandRow(panel, btnWidth, starterRowTop, selectedRegistration, template);
            starterRowTop += starterRowHeight;
        }

        int commandsTop = starterRowTop + 8;
        panel.Controls.Add(new Label()
        {
            Text = L("Project Commands", "프로젝트 명령"),
            Left = 16,
            Top = commandsTop,
            Width = btnWidth - 32,
            Height = 16,
            Font = UiFont(8.8f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        panel.Controls.Add(new Label()
        {
            Text = L("Saved commands are written to `.codex-discord\\\\commands.json` for this workspace.", "저장한 명령은 이 워크스페이스의 `.codex-discord\\\\commands.json`에 기록됩니다."),
            Left = 16,
            Top = commandsTop + 18,
            Width = btnWidth - 32,
            Height = 18,
            Font = UiFont(8.0f),
            ForeColor = FgGray,
            BackColor = Color.Transparent
        });

        int listTop = commandsTop + 40;
        if (commands.Length == 0)
        {
            panel.Controls.Add(new Label()
            {
                Text = L("No commands yet. Add one below to create this project's structured interface.", "아직 명령이 없습니다. 아래에서 추가해 이 프로젝트의 정형 인터페이스를 만드세요."),
                Left = 16,
                Top = listTop + 4,
                Width = btnWidth - 32,
                Height = 18,
                Font = UiFont(8.6f),
                ForeColor = FgGray,
                BackColor = Color.Transparent
            });
        }
        else
        {
            int rowTop = listTop;
            foreach (object commandObj in commands)
            {
                var command = ToDictionary(commandObj);
                if (command == null)
                    continue;

                AddMinimalProjectCommandRow(panel, btnWidth, rowTop, selectedRegistration, command);
                rowTop += rowHeight;
            }
        }

        var addCommandBtn = MakeDarkButton(L("Add Command", "명령 추가"), btnWidth - 132, panelHeight - 48, 116, 32, AccentBlue, Color.White);
        addCommandBtn.Click += (s, e) => {
            if (OpenProjectCommandEditorDialog(selectedRegistration, null))
                RebuildControlPanel();
        };
        panel.Controls.Add(addCommandBtn);

        controlPanel.Controls.Add(panel);
        return y + panelHeight + 10;
    }

    private int AddMinimalWorkspaceConnectPanel(int y, int btnWidth)
    {
        bool compact = btnWidth < 860;
        int panelHeight = compact ? 514 : 384;
        var panel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = panelHeight, BackColor = BgPanel };
        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, panelHeight), 8))
            panel.Region = new Region(path);

        panel.Controls.Add(new Label()
        {
            Text = L("Link Channel", "채널 연결"),
            Left = 16, Top = 14, Width = btnWidth - 32, Height = 22,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        });

        var env = LoadEnv();
        string defaultGuildId = "";
        env.TryGetValue("DISCORD_GUILD_ID", out defaultGuildId);
        string defaultBaseDir = "";
        env.TryGetValue("BASE_PROJECT_DIR", out defaultBaseDir);
        string currentGuildId = defaultGuildId ?? "";
        int fieldWidth = btnWidth - 32;
        int folderFieldWidth = compact ? fieldWidth : btnWidth - 144;
        int folderButtonLeft = compact ? 16 : btnWidth - 120;
        int folderButtonTop = compact ? 216 : 178;
        int folderButtonWidth = compact ? fieldWidth : 104;
        int agentTop = compact ? 254 : 216;
        int agentFieldTop = compact ? 272 : 234;
        int agentWidth = compact ? fieldWidth : 220;
        int freshTop = compact ? 312 : 236;
        int freshLeft = compact ? 16 : 252;
        int freshWidth = compact ? fieldWidth : btnWidth - 448;
        int allowedTop = compact ? 346 : 272;
        int allowedFieldTop = compact ? 364 : 290;
        int saveTop = compact ? 408 : 332;
        int saveWidth = compact ? fieldWidth : 180;
        int removeWidth = compact ? fieldWidth : 132;
        int removeLeft = compact ? 16 : btnWidth - (saveWidth + removeWidth + 26);
        int removeTop = compact ? saveTop + 40 : saveTop;
        int saveLeft = compact ? 16 : btnWidth - 196;

        panel.Controls.Add(new Label()
        {
            Text = L("Saved Link", "저장된 연결"),
            Left = 16, Top = 50, Width = 180, Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        });

        var existingCombo = new ComboBox()
        {
            Left = 16, Top = 68, Width = fieldWidth, Height = 28,
            DropDownStyle = ComboBoxStyle.DropDownList,
            BackColor = BgDark,
            ForeColor = Color.White,
            Font = UiFont(9.4f)
        };
        foreach (var choice in BuildRegistrationChoices(defaultGuildId))
            existingCombo.Items.Add(choice);
        if (existingCombo.Items.Count > 0)
            existingCombo.SelectedIndex = 0;
        panel.Controls.Add(existingCombo);

        panel.Controls.Add(new Label()
        {
            Text = L("Discord Channel ID", "디스코드 채널 ID"),
            Left = 16, Top = 108, Width = 150, Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        });

        var channelBox = new TextBox()
        {
            Left = 16, Top = 126, Width = fieldWidth, Height = 30,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.4f)
        };
        channelBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "e.g. 123456789012345678");
        };
        panel.Controls.Add(channelBox);

        panel.Controls.Add(new Label()
        {
            Text = L("Workspace Folder", "워크스페이스 폴더"),
            Left = 16, Top = 162, Width = 150, Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        });

        var folderBox = new TextBox()
        {
            Left = 16, Top = 180, Width = folderFieldWidth, Height = 30,
            Text = "",
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(9.4f)
        };
        folderBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, string.IsNullOrWhiteSpace(defaultBaseDir) ? "C:\\Projects\\repo" : defaultBaseDir);
        };
        panel.Controls.Add(folderBox);

        var browseBtn = MakeDarkButton(L("Browse", "찾아보기"), folderButtonLeft, folderButtonTop, folderButtonWidth, 34, BgButton, FgWhite);
        browseBtn.Click += (s, e) => {
            using (var fbd = new FolderBrowserDialog())
            {
                fbd.Description = L("Select the project folder for this Discord channel", "이 디스코드 채널에 연결할 프로젝트 폴더를 선택하세요.");
                if (!string.IsNullOrWhiteSpace(folderBox.Text) && Directory.Exists(folderBox.Text))
                    fbd.SelectedPath = folderBox.Text;
                else if (!string.IsNullOrWhiteSpace(defaultBaseDir) && Directory.Exists(defaultBaseDir))
                    fbd.SelectedPath = defaultBaseDir;
                if (fbd.ShowDialog() == DialogResult.OK)
                    folderBox.Text = fbd.SelectedPath;
            }
        };
        panel.Controls.Add(browseBtn);

        panel.Controls.Add(new Label()
        {
            Text = L("Default Mode", "기본 모드"),
            Left = 16, Top = agentTop, Width = 140, Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        });

        var modeCombo = new ComboBox()
        {
            Left = 16, Top = agentFieldTop, Width = agentWidth, Height = 28,
            DropDownStyle = ComboBoxStyle.DropDownList,
            BackColor = BgDark,
            ForeColor = Color.White,
            Font = UiFont(9.4f)
        };
        foreach (var choice in BuildModeChoices())
            modeCombo.Items.Add(choice);
        if (modeCombo.Items.Count > 0)
            modeCombo.SelectedIndex = 0;
        panel.Controls.Add(modeCombo);

        string allowedModesCsv = "";

        var freshCheck = new CheckBox()
        {
            Text = ResetNextSessionLabel(),
            Left = freshLeft, Top = freshTop, Width = freshWidth, Height = 20,
            Font = UiFont(8.4f),
            ForeColor = FgGray, BackColor = Color.Transparent,
            Checked = false
        };
        panel.Controls.Add(freshCheck);

        var connectBtn = MakeDarkButton(L("Save Channel Link", "채널 연결 저장"), saveLeft, saveTop, saveWidth, 34, AccentBlue, Color.White);
        panel.Controls.Add(new Label()
        {
            Text = L("Allowed Modes (comma-separated)", "허용 모드 (쉼표로 구분)"),
            Left = 16, Top = allowedTop, Width = fieldWidth, Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        });
        ((Label)panel.Controls[panel.Controls.Count - 1]).Text = L("Optional Extra Modes", "선택 가능한 추가 모드");
        var allowedBox = new TextBox()
        {
            Left = 16, Top = allowedFieldTop, Width = compact ? fieldWidth : fieldWidth - 128, Height = 30,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.0f)
        };
        allowedBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "kiwoom,frontend-ui");
        };
        panel.Controls.Add(allowedBox);
        allowedBox.ReadOnly = true;
        panel.Controls.Add(new Label()
        {
            Text = L("Optional Extra Modes", "선택 가능한 추가 모드"),
            Left = 16, Top = allowedTop, Width = fieldWidth, Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray, BackColor = BgPanel
        });

        var chooseModesBtn = MakeDarkButton(
            L("Choose", "선택"),
            compact ? 16 : btnWidth - 120,
            compact ? allowedFieldTop + 38 : allowedFieldTop,
            compact ? fieldWidth : 104,
            34,
            BgButton,
            FgWhite
        );
        chooseModesBtn.Text = L("Pick Extra Modes", "모드 선택");
        chooseModesBtn.Click += (s, e) => {
            var selectedModeChoice = modeCombo.SelectedItem as ModeChoice;
            string selectedModeValue = selectedModeChoice == null ? "" : selectedModeChoice.Value;
            allowedModesCsv = NormalizeAllowedModesCsv(selectedModeValue, ShowAllowedModesPicker(allowedModesCsv));
            allowedBox.Text = BuildAllowedModesSummary(selectedModeValue, allowedModesCsv);
            modeCombo.Items.Clear();
            foreach (var choice in BuildModeChoices(ParseAgentTypesCsv(allowedModesCsv)))
                modeCombo.Items.Add(choice);
            SelectModeChoice(modeCombo, selectedModeValue);
        };
        panel.Controls.Add(chooseModesBtn);

        var removeBtn = MakeDarkButton(
            L("Remove Link", "연결 삭제"),
            removeLeft,
            removeTop,
            removeWidth,
            34,
            Color.FromArgb(34, 45, 58),
            Color.FromArgb(216, 223, 232)
        );
        removeBtn.Enabled = false;
        removeBtn.Click += (s, e) => {
            var selectedRegistration = existingCombo.SelectedItem as RegistrationChoice;
            if (selectedRegistration == null || string.IsNullOrWhiteSpace(selectedRegistration.ChannelId))
                return;

            var confirm = MessageBox.Show(
                L("Remove this saved channel link?\n\nThe Discord channel will stay, but this controller will stop routing it to the workspace.", "저장된 채널 연결을 삭제할까요?\n\n디스코드 채널 자체는 남아 있지만, 이 컨트롤러의 워크스페이스 연결은 제거됩니다."),
                L("Remove Link", "연결 삭제"),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning
            );
            if (confirm != DialogResult.Yes)
                return;

            if (RunRegistryAction("remove-registration", "--channel-id", selectedRegistration.ChannelId))
                RebuildControlPanel();
        };
        panel.Controls.Add(removeBtn);

        existingCombo.SelectedIndexChanged += (s, e) => {
            var selectedRegistration = existingCombo.SelectedItem as RegistrationChoice;
            if (selectedRegistration == null) return;
            channelBox.Text = selectedRegistration.ChannelId;
            currentGuildId = string.IsNullOrWhiteSpace(selectedRegistration.GuildId) ? defaultGuildId ?? "" : selectedRegistration.GuildId;
            folderBox.Text = selectedRegistration.ProjectPath;
            allowedModesCsv = NormalizeAllowedModesCsv(selectedRegistration.WorkspaceDefaultAgentType, selectedRegistration.AllowedAgentsCsv ?? "");
            allowedBox.Text = BuildAllowedModesSummary(selectedRegistration.WorkspaceDefaultAgentType, allowedModesCsv);
            modeCombo.Items.Clear();
            foreach (var choice in BuildModeChoices(ParseAgentTypesCsv(allowedModesCsv)))
                modeCombo.Items.Add(choice);
            SelectModeChoice(modeCombo, selectedRegistration.WorkspaceDefaultAgentType);
            freshCheck.Checked = false;
            removeBtn.Visible = !string.IsNullOrWhiteSpace(selectedRegistration.ChannelId);
            removeBtn.Enabled = !string.IsNullOrWhiteSpace(selectedRegistration.ChannelId);
        };
        var initialRegistration = existingCombo.SelectedItem as RegistrationChoice;
        if (initialRegistration != null)
        {
            allowedModesCsv = NormalizeAllowedModesCsv(initialRegistration.WorkspaceDefaultAgentType, initialRegistration.AllowedAgentsCsv ?? "");
            allowedBox.Text = BuildAllowedModesSummary(initialRegistration.WorkspaceDefaultAgentType, allowedModesCsv);
            removeBtn.Visible = !string.IsNullOrWhiteSpace(initialRegistration.ChannelId);
            removeBtn.Enabled = !string.IsNullOrWhiteSpace(initialRegistration.ChannelId);
        }
        connectBtn.Click += (s, e) => {
            string channelId = channelBox.Text.Trim();
            string guildId = (currentGuildId ?? "").Trim();
            string projectPath = folderBox.Text.Trim();
            var selectedChoice = modeCombo.SelectedItem as ModeChoice;
            string selectedMode = selectedChoice == null ? "" : selectedChoice.Value;
            string allowedAgentsCsv = NormalizeAllowedModesCsv(selectedMode, allowedModesCsv);

            if (string.IsNullOrWhiteSpace(channelId) || string.IsNullOrWhiteSpace(projectPath))
            {
                MessageBox.Show(L("Channel ID and Workspace Folder are required.", "채널 ID와 워크스페이스 폴더를 입력하세요."), L("Link Channel", "채널 연결"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            if (string.IsNullOrWhiteSpace(guildId))
            {
                MessageBox.Show(L("Set the Discord Server ID in Settings first.", "먼저 설정에서 Discord 서버 ID를 입력하세요."), L("Link Channel", "채널 연결"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            if (!Directory.Exists(projectPath))
            {
                MessageBox.Show(L("Workspace Folder does not exist:\n", "워크스페이스 폴더가 없습니다:\n") + projectPath, L("Link Channel", "채널 연결"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            bool success = RunRegistryAction(
                "connect-workspace",
                "--channel-id", channelId,
                "--guild-id", guildId,
                "--project-path", projectPath,
                "--agent-type", string.IsNullOrWhiteSpace(selectedMode) ? "generic" : selectedMode,
                "--allowed-agents", allowedAgentsCsv,
                "--fresh-session", freshCheck.Checked ? "true" : "false"
            );

            if (success)
            {
                activeControlPanelTab = "connect";
                MessageBox.Show(
                    L("Channel link saved. Send a normal Discord message in that channel to start or resume this workspace.", "채널 연결을 저장했습니다. 이제 해당 채널에서 일반 메시지를 보내면 이 워크스페이스로 시작하거나 이어집니다."),
                    L("Link Channel", "채널 연결"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                RebuildControlPanel();
            }
        };
        panel.Controls.Add(connectBtn);

        controlPanel.Controls.Add(panel);
        return y + panelHeight + 10;
    }

    private int AddMinimalWorkspaceConnectPanelV2(int y, int btnWidth)
    {
        bool compact = btnWidth < 860;
        int fieldWidth = btnWidth - 32;
        int folderFieldWidth = compact ? fieldWidth : btnWidth - 144;
        int folderButtonLeft = compact ? 16 : btnWidth - 120;
        int folderButtonTop = compact ? 252 : 200;
        int folderButtonWidth = compact ? fieldWidth : 104;
        int agentTop = compact ? 294 : 236;
        int agentFieldTop = compact ? 312 : 254;
        int agentWidth = compact ? fieldWidth : 220;
        int freshTop = compact ? 350 : 256;
        int freshLeft = compact ? 16 : 252;
        int freshWidth = compact ? fieldWidth : btnWidth - 276;
        int allowedTop = compact ? 382 : 292;
        int allowedFieldTop = compact ? 400 : 310;
        int runtimeHeadingTop = compact ? 482 : 354;
        int runtimeCheckTop = compact ? 500 : 372;
        int runtimeStatusTop = compact ? 524 : 396;
        int runtimePanelTop = compact ? 566 : 440;
        int runtimePanelHeight = btnWidth < 700 ? 352 : 316;
        int saveWidth = compact ? fieldWidth : 180;
        int removeWidth = compact ? fieldWidth : 132;
        int saveLeft = compact ? 16 : btnWidth - 196;
        int removeLeft = compact ? 16 : btnWidth - (saveWidth + removeWidth + 26);
        int panelHeight = compact ? 670 : 496;
        var panel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = panelHeight, BackColor = BgPanel };
        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, panelHeight), 8))
            panel.Region = new Region(path);

        panel.Controls.Add(new Label()
        {
            Text = L("Link Channel", "채널 연결"),
            Left = 16,
            Top = 14,
            Width = btnWidth - 32,
            Height = 22,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite,
            BackColor = Color.Transparent
        });

        panel.Controls.Add(new Label()
        {
            Text = L(
                "Save the channel link first. Generic mode already handles normal chat, ranked lists, and JSON answers. Turn on runtime contract only when the project already reads inbox/outbox JSON itself.",
                "먼저 채널 연결을 저장하세요. 프로젝트가 inbox/outbox JSON을 직접 읽을 때만 runtime contract를 켜세요."
            ),
            Left = 16,
            Top = 40,
            Width = btnWidth - 32,
            Height = compact ? 34 : 18,
            Font = UiFont(8.4f),
            ForeColor = FgGray,
            BackColor = Color.Transparent
        });

        var env = LoadEnv();
        string defaultGuildId = "";
        env.TryGetValue("DISCORD_GUILD_ID", out defaultGuildId);
        string defaultBaseDir = "";
        env.TryGetValue("BASE_PROJECT_DIR", out defaultBaseDir);
        string currentGuildId = defaultGuildId ?? "";
        string allowedModesCsv = "";
        bool suppressContractFieldEvents = false;
        var contractSettings = BuildDefaultRuntimeContractSettings();
        Action loadContractFromWorkspace = null;

        panel.Controls.Add(new Label()
        {
            Text = L("Saved Link", "저장된 연결"),
            Left = 16,
            Top = 84,
            Width = 180,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var existingCombo = new ComboBox()
        {
            Left = 16,
            Top = 102,
            Width = fieldWidth,
            Height = 28,
            DropDownStyle = ComboBoxStyle.DropDownList,
            BackColor = BgDark,
            ForeColor = Color.White,
            Font = UiFont(9.4f)
        };
        foreach (var choice in BuildRegistrationChoices(defaultGuildId))
            existingCombo.Items.Add(choice);
        if (existingCombo.Items.Count > 0)
            existingCombo.SelectedIndex = 0;
        panel.Controls.Add(existingCombo);

        panel.Controls.Add(new Label()
        {
            Text = L("Discord Channel ID", "디스코드 채널 ID"),
            Left = 16,
            Top = 142,
            Width = 160,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var channelBox = new TextBox()
        {
            Left = 16,
            Top = 160,
            Width = fieldWidth,
            Height = 30,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.4f)
        };
        channelBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "e.g. 123456789012345678");
        };
        panel.Controls.Add(channelBox);

        panel.Controls.Add(new Label()
        {
            Text = L("Workspace Folder", "워크스페이스 폴더"),
            Left = 16,
            Top = 196,
            Width = 160,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var folderBox = new TextBox()
        {
            Left = 16,
            Top = 214,
            Width = folderFieldWidth,
            Height = 30,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(9.4f)
        };
        folderBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, string.IsNullOrWhiteSpace(defaultBaseDir) ? "C:\\Projects\\repo" : defaultBaseDir);
        };
        panel.Controls.Add(folderBox);

        var browseBtn = MakeDarkButton(L("Browse", "찾아보기"), folderButtonLeft, folderButtonTop, folderButtonWidth, 34, BgButton, FgWhite);
        browseBtn.Click += (s, e) => {
            using (var fbd = new FolderBrowserDialog())
            {
                fbd.Description = L("Select the project folder for this Discord channel", "이 디스코드 채널에 연결할 프로젝트 폴더를 선택하세요.");
                if (!string.IsNullOrWhiteSpace(folderBox.Text) && Directory.Exists(folderBox.Text))
                    fbd.SelectedPath = folderBox.Text;
                else if (!string.IsNullOrWhiteSpace(defaultBaseDir) && Directory.Exists(defaultBaseDir))
                    fbd.SelectedPath = defaultBaseDir;
                if (fbd.ShowDialog() == DialogResult.OK)
                {
                    folderBox.Text = fbd.SelectedPath;
                    if (loadContractFromWorkspace != null)
                        loadContractFromWorkspace();
                }
            }
        };
        panel.Controls.Add(browseBtn);

        panel.Controls.Add(new Label()
        {
            Text = L("Default Mode", "기본 모드"),
            Left = 16,
            Top = agentTop,
            Width = 140,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var modeCombo = new ComboBox()
        {
            Left = 16,
            Top = agentFieldTop,
            Width = agentWidth,
            Height = 28,
            DropDownStyle = ComboBoxStyle.DropDownList,
            BackColor = BgDark,
            ForeColor = Color.White,
            Font = UiFont(9.4f)
        };
        foreach (var choice in BuildModeChoices())
            modeCombo.Items.Add(choice);
        if (modeCombo.Items.Count > 0)
            modeCombo.SelectedIndex = 0;
        panel.Controls.Add(modeCombo);

        var freshCheck = new CheckBox()
        {
            Text = ResetNextSessionLabel(),
            Left = freshLeft,
            Top = freshTop,
            Width = freshWidth,
            Height = 20,
            Font = UiFont(8.4f),
            ForeColor = FgGray,
            BackColor = Color.Transparent,
            Checked = false
        };
        panel.Controls.Add(freshCheck);

        panel.Controls.Add(new Label()
        {
            Text = L("Optional Extra Modes", "선택 가능한 추가 모드"),
            Left = 16,
            Top = allowedTop,
            Width = fieldWidth,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var allowedBox = new TextBox()
        {
            Left = 16,
            Top = allowedFieldTop,
            Width = compact ? fieldWidth : fieldWidth - 128,
            Height = 30,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.0f),
            ReadOnly = true
        };
        allowedBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "kiwoom,frontend-ui");
        };
        panel.Controls.Add(allowedBox);

        var chooseModesBtn = MakeDarkButton(
            L("Pick Extra Modes", "모드 선택"),
            compact ? 16 : btnWidth - 120,
            compact ? allowedFieldTop + 38 : allowedFieldTop,
            compact ? fieldWidth : 104,
            34,
            BgButton,
            FgWhite
        );
        panel.Controls.Add(chooseModesBtn);

        panel.Controls.Add(new Label()
        {
            Text = L("Project Runtime Contract", "프로젝트 Runtime Contract"),
            Left = 16,
            Top = runtimeHeadingTop,
            Width = fieldWidth,
            Height = 16,
            Font = UiFont(10.2f, FontStyle.Bold),
            ForeColor = FgWhite,
            BackColor = Color.Transparent
        });

        var runtimeCheck = new CheckBox()
        {
            Text = L("Use workspace inbox/outbox transport (.codex-discord)", "워크스페이스 inbox/outbox transport 사용 (.codex-discord)"),
            Left = 16,
            Top = runtimeCheckTop,
            Width = fieldWidth,
            Height = 20,
            Font = UiFont(8.4f),
            ForeColor = FgGray,
            BackColor = Color.Transparent,
            Checked = false
        };
        panel.Controls.Add(runtimeCheck);

        var runtimeStatusLabel = new Label()
        {
            Left = 16,
            Top = runtimeStatusTop,
            Width = fieldWidth,
            Height = 34,
            Font = UiFont(8.2f),
            ForeColor = FgGray,
            BackColor = Color.Transparent
        };
        panel.Controls.Add(runtimeStatusLabel);

        var runtimePanel = new Panel()
        {
            Left = 16,
            Top = runtimePanelTop,
            Width = fieldWidth,
            Height = runtimePanelHeight,
            BackColor = Color.FromArgb(28, 32, 39),
            Visible = false
        };
        using (var path = RoundedRect(new Rectangle(0, 0, runtimePanel.Width, runtimePanel.Height), 8))
            runtimePanel.Region = new Region(path);
        panel.Controls.Add(runtimePanel);

        int runtimeInnerWidth = runtimePanel.Width - 24;
        int runtimeHalfWidth = (runtimeInnerWidth - 12) / 2;

        runtimePanel.Controls.Add(new Label()
        {
            Text = L("Sync Command", "동기화 명령"),
            Left = 12,
            Top = 12,
            Width = runtimeInnerWidth,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var syncCommandBox = new TextBox()
        {
            Left = 12,
            Top = 30,
            Width = runtimeInnerWidth,
            Height = 30,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.0f)
        };
        syncCommandBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "node dist/index.js discord-runtime run-once");
        };
        runtimePanel.Controls.Add(syncCommandBox);

        runtimePanel.Controls.Add(new Label()
        {
            Text = L("Contract Root", "Contract 루트"),
            Left = 12,
            Top = 66,
            Width = runtimeInnerWidth,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var rootDirBox = new TextBox()
        {
            Left = 12,
            Top = 84,
            Width = runtimeInnerWidth,
            Height = 30,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.0f)
        };
        rootDirBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, ".codex-discord");
        };
        runtimePanel.Controls.Add(rootDirBox);

        runtimePanel.Controls.Add(new Label()
        {
            Text = L("Inbox Dir", "Inbox 경로"),
            Left = 12,
            Top = 120,
            Width = runtimeHalfWidth,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var inboxDirBox = new TextBox()
        {
            Left = 12,
            Top = 138,
            Width = runtimeHalfWidth,
            Height = 30,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.0f)
        };
        inboxDirBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "inbox");
        };
        runtimePanel.Controls.Add(inboxDirBox);

        runtimePanel.Controls.Add(new Label()
        {
            Text = L("Outbox Dir", "Outbox 경로"),
            Left = 24 + runtimeHalfWidth,
            Top = 120,
            Width = runtimeHalfWidth,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var outboxDirBox = new TextBox()
        {
            Left = 24 + runtimeHalfWidth,
            Top = 138,
            Width = runtimeHalfWidth,
            Height = 30,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.0f)
        };
        outboxDirBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "outbox");
        };
        runtimePanel.Controls.Add(outboxDirBox);

        runtimePanel.Controls.Add(new Label()
        {
            Text = L("Preview", "미리보기"),
            Left = 12,
            Top = 174,
            Width = runtimeInnerWidth,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var previewBox = new TextBox()
        {
            Left = 12,
            Top = 192,
            Width = runtimeInnerWidth,
            Height = 62,
            Multiline = true,
            ReadOnly = true,
            ScrollBars = ScrollBars.Vertical,
            BackColor = Color.FromArgb(24, 27, 33),
            ForeColor = Color.FromArgb(212, 220, 230),
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(8.1f)
        };
        runtimePanel.Controls.Add(previewBox);

        bool stackContractButtons = runtimePanel.Width < 560;
        int contractButtonWidth = stackContractButtons
            ? (runtimePanel.Width - 36) / 2
            : (runtimePanel.Width - 42) / 4;
        int contractButtonTop = 266;

        var saveContractBtn = MakeDarkButton(
            L("Save Contract", "Contract 저장"),
            12,
            contractButtonTop,
            contractButtonWidth,
            32,
            AccentBlue,
            Color.White
        );
        runtimePanel.Controls.Add(saveContractBtn);

        var validateContractBtn = MakeDarkButton(
            L("Validate", "검증"),
            stackContractButtons ? 24 + contractButtonWidth : 22 + contractButtonWidth,
            contractButtonTop,
            contractButtonWidth,
            32,
            BgButton,
            FgWhite
        );
        runtimePanel.Controls.Add(validateContractBtn);

        var openContractBtn = MakeDarkButton(
            L("Open Folder", "폴더 열기"),
            stackContractButtons ? 12 : 32 + contractButtonWidth * 2,
            stackContractButtons ? contractButtonTop + 38 : contractButtonTop,
            contractButtonWidth,
            32,
            BgButton,
            FgWhite
        );
        runtimePanel.Controls.Add(openContractBtn);

        var removeContractBtn = MakeDarkButton(
            L("Remove Contract", "Contract 제거"),
            stackContractButtons ? 24 + contractButtonWidth : 42 + contractButtonWidth * 3,
            stackContractButtons ? contractButtonTop + 38 : contractButtonTop,
            contractButtonWidth,
            32,
            Color.FromArgb(34, 45, 58),
            Color.FromArgb(216, 223, 232)
        );
        runtimePanel.Controls.Add(removeContractBtn);

        var connectBtn = MakeDarkButton(L("Save Channel Link", "채널 연결 저장"), saveLeft, 0, saveWidth, 34, AccentBlue, Color.White);
        panel.Controls.Add(connectBtn);

        var removeBtn = MakeDarkButton(
            L("Remove Link", "연결 제거"),
            removeLeft,
            0,
            removeWidth,
            34,
            Color.FromArgb(34, 45, 58),
            Color.FromArgb(216, 223, 232)
        );
        removeBtn.Visible = false;
        removeBtn.Enabled = false;
        panel.Controls.Add(removeBtn);

        Action syncAllowedModesSummary = () =>
        {
            var selectedModeChoice = modeCombo.SelectedItem as ModeChoice;
            string selectedModeValue = selectedModeChoice == null ? "" : selectedModeChoice.Value;
            allowedModesCsv = NormalizeAllowedModesCsv(selectedModeValue, allowedModesCsv);
            allowedBox.Text = BuildAllowedModesSummary(selectedModeValue, allowedModesCsv);
        };

        Action applyContractSettingsToFields = () =>
        {
            suppressContractFieldEvents = true;
            rootDirBox.Text = contractSettings.RootDir ?? "";
            inboxDirBox.Text = contractSettings.InboxDir ?? "";
            outboxDirBox.Text = contractSettings.OutboxDir ?? "";
            syncCommandBox.Text = contractSettings.SyncCommandText ?? "";
            suppressContractFieldEvents = false;
        };

        Action readContractSettingsFromFields = () =>
        {
            contractSettings.RootDir = rootDirBox.Text.Trim();
            contractSettings.InboxDir = inboxDirBox.Text.Trim();
            contractSettings.OutboxDir = outboxDirBox.Text.Trim();
            contractSettings.SyncCommandText = syncCommandBox.Text.Trim();
        };

        Action refreshContractPreview = () =>
        {
            if (!suppressContractFieldEvents)
                readContractSettingsFromFields();
            previewBox.Text = BuildRuntimeContractPreviewText(folderBox.Text.Trim(), contractSettings);
        };

        Action refreshRuntimeStatus = () =>
        {
            runtimeStatusLabel.Text = runtimeCheck.Checked
                ? L(
                    "Controller writes inbox JSON into this workspace and waits for outbox replies from the project runtime.",
                    "컨트롤러가 이 워크스페이스에 inbox JSON을 쓰고, 프로젝트 runtime이 만든 outbox 답장을 기다립니다."
                )
                : L(
                    "Controller sends a normal Codex session prompt. Leave this off unless the workspace already implements the contract.",
                    "컨트롤러가 일반 Codex 세션 프롬프트를 보냅니다. 워크스페이스가 contract를 이미 구현했을 때만 켜세요."
                );
        };

        Action updateRuntimeLayout = () =>
        {
            runtimePanel.Visible = runtimeCheck.Checked;
            refreshRuntimeStatus();

            int buttonTop = runtimeCheck.Checked
                ? runtimePanel.Top + runtimePanel.Height + 16
                : runtimeStatusLabel.Top + runtimeStatusLabel.Height + 16;

            connectBtn.Top = buttonTop;
            removeBtn.Top = compact ? buttonTop + 44 : buttonTop;
            panel.Height = compact ? removeBtn.Top + removeBtn.Height + 18 : connectBtn.Top + connectBtn.Height + 18;
            using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, panel.Height), 8))
                panel.Region = new Region(path);
        };

        loadContractFromWorkspace = () =>
        {
            string projectPath = folderBox.Text.Trim();
            bool hasExistingContract = !string.IsNullOrWhiteSpace(projectPath)
                && File.Exists(GetRuntimeContractFilePath(projectPath));
            contractSettings = hasExistingContract
                ? LoadRuntimeContractSettings(projectPath)
                : BuildDefaultRuntimeContractSettings();
            applyContractSettingsToFields();

            suppressContractFieldEvents = true;
            runtimeCheck.Checked = hasExistingContract;
            suppressContractFieldEvents = false;

            refreshContractPreview();
            updateRuntimeLayout();
        };

        Action<RegistrationChoice> applyRegistration = (selectedRegistration) =>
        {
            if (selectedRegistration == null)
                return;

            channelBox.Text = selectedRegistration.ChannelId ?? "";
            currentGuildId = string.IsNullOrWhiteSpace(selectedRegistration.GuildId) ? defaultGuildId ?? "" : selectedRegistration.GuildId;
            folderBox.Text = selectedRegistration.ProjectPath ?? "";
            allowedModesCsv = NormalizeAllowedModesCsv(selectedRegistration.WorkspaceDefaultAgentType, selectedRegistration.AllowedAgentsCsv ?? "");
            modeCombo.Items.Clear();
            foreach (var choice in BuildModeChoices(ParseAgentTypesCsv(allowedModesCsv)))
                modeCombo.Items.Add(choice);
            SelectModeChoice(modeCombo, selectedRegistration.WorkspaceDefaultAgentType);
            syncAllowedModesSummary();
            freshCheck.Checked = false;
            removeBtn.Visible = !string.IsNullOrWhiteSpace(selectedRegistration.ChannelId);
            removeBtn.Enabled = !string.IsNullOrWhiteSpace(selectedRegistration.ChannelId);
            loadContractFromWorkspace();
        };

        EventHandler contractFieldChanged = (s, e) =>
        {
            if (suppressContractFieldEvents)
                return;
            refreshContractPreview();
        };

        rootDirBox.TextChanged += contractFieldChanged;
        inboxDirBox.TextChanged += contractFieldChanged;
        outboxDirBox.TextChanged += contractFieldChanged;
        syncCommandBox.TextChanged += contractFieldChanged;
        folderBox.TextChanged += (s, e) => { refreshContractPreview(); };
        folderBox.Leave += (s, e) => {
            if (loadContractFromWorkspace != null)
                loadContractFromWorkspace();
        };
        runtimeCheck.CheckedChanged += (s, e) => {
            if (suppressContractFieldEvents)
                return;
            if (runtimeCheck.Checked)
                refreshContractPreview();
            updateRuntimeLayout();
        };

        chooseModesBtn.Click += (s, e) => {
            var selectedModeChoice = modeCombo.SelectedItem as ModeChoice;
            string selectedModeValue = selectedModeChoice == null ? "" : selectedModeChoice.Value;
            allowedModesCsv = NormalizeAllowedModesCsv(selectedModeValue, ShowAllowedModesPicker(allowedModesCsv));
            modeCombo.Items.Clear();
            foreach (var choice in BuildModeChoices(ParseAgentTypesCsv(allowedModesCsv)))
                modeCombo.Items.Add(choice);
            SelectModeChoice(modeCombo, selectedModeValue);
            syncAllowedModesSummary();
        };

        modeCombo.SelectedIndexChanged += (s, e) => { syncAllowedModesSummary(); };

        saveContractBtn.Click += (s, e) => {
            string projectPath = folderBox.Text.Trim();
            if (!Directory.Exists(projectPath))
            {
                MessageBox.Show(
                    L("Choose an existing workspace folder first.", "먼저 존재하는 워크스페이스 폴더를 선택하세요."),
                    L("Runtime Contract", "Runtime Contract"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            readContractSettingsFromFields();
            string error;
            if (!SaveRuntimeContractSettings(projectPath, contractSettings, out error))
            {
                MessageBox.Show(error, L("Runtime Contract", "Runtime Contract"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            loadContractFromWorkspace();
            MessageBox.Show(
                L("Runtime contract saved for this workspace.", "이 워크스페이스용 runtime contract를 저장했습니다."),
                L("Runtime Contract", "Runtime Contract"),
                MessageBoxButtons.OK,
                MessageBoxIcon.Information
            );
        };

        validateContractBtn.Click += (s, e) => {
            readContractSettingsFromFields();
            string error;
            if (!ValidateRuntimeContractSettings(folderBox.Text.Trim(), contractSettings, out error))
            {
                MessageBox.Show(error, L("Runtime Contract", "Runtime Contract"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            refreshContractPreview();
            MessageBox.Show(
                previewBox.Text,
                L("Runtime Contract Preview", "Runtime Contract 미리보기"),
                MessageBoxButtons.OK,
                MessageBoxIcon.Information
            );
        };

        openContractBtn.Click += (s, e) => {
            readContractSettingsFromFields();
            string error;
            string projectPath = folderBox.Text.Trim();
            if (!ValidateRuntimeContractSettings(projectPath, contractSettings, out error))
            {
                MessageBox.Show(error, L("Runtime Contract", "Runtime Contract"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            try
            {
                var preview = BuildRuntimeContractPreview(projectPath, contractSettings);
                Directory.CreateDirectory(preview.RootPath);
                Process.Start("explorer.exe", QuoteArg(preview.RootPath));
            }
            catch (Exception ex)
            {
                MessageBox.Show(ex.Message, L("Runtime Contract", "Runtime Contract"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        };

        removeContractBtn.Click += (s, e) => {
            string projectPath = folderBox.Text.Trim();
            string contractPath = GetRuntimeContractFilePath(projectPath);
            if (!File.Exists(contractPath))
            {
                MessageBox.Show(
                    L("No runtime contract file exists for this workspace yet.", "이 워크스페이스에는 아직 runtime contract 파일이 없습니다."),
                    L("Runtime Contract", "Runtime Contract"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                return;
            }

            var confirm = MessageBox.Show(
                L("Remove the runtime contract file for this workspace?", "이 워크스페이스의 runtime contract 파일을 제거할까요?"),
                L("Runtime Contract", "Runtime Contract"),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning
            );
            if (confirm != DialogResult.Yes)
                return;

            string error;
            if (!DeleteRuntimeContract(projectPath, out error))
            {
                MessageBox.Show(error, L("Runtime Contract", "Runtime Contract"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            contractSettings = BuildDefaultRuntimeContractSettings();
            applyContractSettingsToFields();
            suppressContractFieldEvents = true;
            runtimeCheck.Checked = false;
            suppressContractFieldEvents = false;
            refreshContractPreview();
            updateRuntimeLayout();
        };

        removeBtn.Click += (s, e) => {
            var selectedRegistration = existingCombo.SelectedItem as RegistrationChoice;
            if (selectedRegistration == null || string.IsNullOrWhiteSpace(selectedRegistration.ChannelId))
                return;

            var confirm = MessageBox.Show(
                L("Remove this saved channel link?\n\nThe Discord channel will stay, but this controller will stop routing it to the workspace.", "이 저장된 채널 연결을 제거할까요?\n\n디스코드 채널은 그대로 있지만, 이 컨트롤러는 더 이상 해당 워크스페이스로 라우팅하지 않습니다."),
                L("Remove Link", "연결 제거"),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning
            );
            if (confirm != DialogResult.Yes)
                return;

            if (RunRegistryAction("remove-registration", "--channel-id", selectedRegistration.ChannelId))
                RebuildControlPanel();
        };

        existingCombo.SelectedIndexChanged += (s, e) => {
            applyRegistration(existingCombo.SelectedItem as RegistrationChoice);
        };

        var initialRegistration = existingCombo.SelectedItem as RegistrationChoice;
        if (initialRegistration != null)
        {
            applyRegistration(initialRegistration);
        }
        else
        {
            syncAllowedModesSummary();
            applyContractSettingsToFields();
            refreshContractPreview();
            updateRuntimeLayout();
        }

        connectBtn.Click += (s, e) => {
            string channelId = channelBox.Text.Trim();
            string guildId = (currentGuildId ?? "").Trim();
            string projectPath = folderBox.Text.Trim();
            var selectedChoice = modeCombo.SelectedItem as ModeChoice;
            string selectedMode = selectedChoice == null ? "" : selectedChoice.Value;
            string allowedAgentsCsv = NormalizeAllowedModesCsv(selectedMode, allowedModesCsv);

            if (string.IsNullOrWhiteSpace(channelId) || string.IsNullOrWhiteSpace(projectPath))
            {
                MessageBox.Show(L("Channel ID and Workspace Folder are required.", "채널 ID와 워크스페이스 폴더를 입력하세요."), L("Link Channel", "채널 연결"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            if (string.IsNullOrWhiteSpace(guildId))
            {
                MessageBox.Show(L("Set the Discord Server ID in Settings first.", "먼저 설정에서 Discord 서버 ID를 입력하세요."), L("Link Channel", "채널 연결"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            if (!Directory.Exists(projectPath))
            {
                MessageBox.Show(L("Workspace Folder does not exist:\n", "워크스페이스 폴더가 없습니다:\n") + projectPath, L("Link Channel", "채널 연결"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            if (runtimeCheck.Checked)
            {
                readContractSettingsFromFields();
                string contractError;
                if (!SaveRuntimeContractSettings(projectPath, contractSettings, out contractError))
                {
                    MessageBox.Show(contractError, L("Runtime Contract", "Runtime Contract"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }
            }
            else
            {
                string contractPath = GetRuntimeContractFilePath(projectPath);
                if (File.Exists(contractPath))
                {
                    var confirmRemove = MessageBox.Show(
                        L("A runtime contract file already exists in this workspace.\n\nChoose Yes to remove it and use the normal Codex session path.\nChoose No to keep the file as-is.", "이 워크스페이스에는 이미 runtime contract 파일이 있습니다.\n\n예를 누르면 파일을 제거하고 일반 Codex 세션 경로를 사용합니다.\n아니오를 누르면 파일을 그대로 둡니다."),
                        L("Link Channel", "채널 연결"),
                        MessageBoxButtons.YesNoCancel,
                        MessageBoxIcon.Question
                    );
                    if (confirmRemove == DialogResult.Cancel)
                        return;
                    if (confirmRemove == DialogResult.Yes)
                    {
                        string contractError;
                        if (!DeleteRuntimeContract(projectPath, out contractError))
                        {
                            MessageBox.Show(contractError, L("Runtime Contract", "Runtime Contract"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                            return;
                        }
                    }
                }
            }

            bool success = RunRegistryAction(
                "connect-workspace",
                "--channel-id", channelId,
                "--guild-id", guildId,
                "--project-path", projectPath,
                "--agent-type", string.IsNullOrWhiteSpace(selectedMode) ? "generic" : selectedMode,
                "--allowed-agents", allowedAgentsCsv,
                "--fresh-session", freshCheck.Checked ? "true" : "false"
            );

            if (success)
            {
                activeControlPanelTab = "connect";
                MessageBox.Show(
                    runtimeCheck.Checked
                        ? L("Channel link and runtime contract saved. The controller will now write inbox JSON for this workspace.", "채널 연결과 runtime contract를 저장했습니다. 이제 이 워크스페이스로 inbox JSON을 씁니다.")
                        : L("Channel link saved. Send a normal Discord message in that channel to start or resume this workspace.", "채널 연결을 저장했습니다. 이제 해당 채널에서 일반 메시지를 보내면 이 워크스페이스를 시작하거나 이어집니다."),
                    L("Link Channel", "채널 연결"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Information
                );
                RebuildControlPanel();
            }
        };

        controlPanel.Controls.Add(panel);
        return y + panel.Height + 10;
    }

    private bool OpenModeEditorDialog(string type, string label, string description, string promptText, bool isBuiltIn)
    {
        var form = new Form()
        {
            Text = L("Edit Mode", "모드 편집"),
            Width = 520,
            Height = 430,
            StartPosition = FormStartPosition.CenterParent,
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false,
            MinimizeBox = false,
            BackColor = BgPanel,
            ForeColor = FgWhite
        };

        form.Controls.Add(new Label()
        {
            Text = L("Mode Type", "모드 타입"),
            Left = 16,
            Top = 16,
            Width = 120,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var typeBox = new TextBox()
        {
            Left = 16,
            Top = 34,
            Width = 468,
            Height = 30,
            Text = type,
            ReadOnly = true,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = DataFont(9.2f)
        };
        form.Controls.Add(typeBox);

        form.Controls.Add(new Label()
        {
            Text = L("Mode Name", "모드 이름"),
            Left = 16,
            Top = 76,
            Width = 120,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var labelBox = new TextBox()
        {
            Left = 16,
            Top = 94,
            Width = 468,
            Height = 30,
            Text = label,
            ReadOnly = isBuiltIn,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(9.2f)
        };
        form.Controls.Add(labelBox);

        form.Controls.Add(new Label()
        {
            Text = L("Summary", "요약"),
            Left = 16,
            Top = 136,
            Width = 120,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var descriptionBox = new TextBox()
        {
            Left = 16,
            Top = 154,
            Width = 468,
            Height = 48,
            Text = description,
            ReadOnly = isBuiltIn,
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(9.0f),
            Multiline = true
        };
        form.Controls.Add(descriptionBox);

        form.Controls.Add(new Label()
        {
            Text = L("Mode Prompt", "모드 프롬프트"),
            Left = 16,
            Top = 214,
            Width = 140,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        });

        var promptBox = new TextBox()
        {
            Left = 16,
            Top = 232,
            Width = 468,
            Height = 96,
            Text = promptText ?? "",
            BackColor = BgDark,
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(9.0f),
            Multiline = true,
            ScrollBars = ScrollBars.Vertical
        };
        form.Controls.Add(promptBox);

        form.Controls.Add(new Label()
        {
            Text = isBuiltIn
                ? L("Built-in modes keep their system instructions. The text below is appended as your operator prompt for this mode.", "기본 모드는 시스템 지시를 유지하고, 아래 텍스트만 사용자 프롬프트로 추가됩니다.")
                : L("Custom modes use this prompt as the reusable instruction block that will be appended to the Codex session.", "커스텀 모드는 아래 프롬프트가 Codex 세션에 재사용 지시문으로 추가됩니다."),
            Left = 16,
            Top = 334,
            Width = 468,
            Height = 32,
            Font = UiFont(8.0f),
            ForeColor = FgGray,
            BackColor = Color.Transparent
        });

        bool saved = false;
        var clearBtn = MakeDarkButton(L("Clear Prompt", "프롬프트 비우기"), 16, 372, 104, 32, Color.FromArgb(32, 35, 41), FgWhite);
        clearBtn.Click += (s, e) => {
            promptBox.Text = "";
        };
        form.Controls.Add(clearBtn);

        var saveBtn = MakeDarkButton(L("Save", "저장"), 380, 372, 104, 32, AccentBlue, Color.White);
        saveBtn.Click += (s, e) => {
            if (isBuiltIn)
            {
                if (RunRegistryAction("upsert-mode-prompt", "--type", type, "--prompt", promptBox.Text.Trim()))
                {
                    saved = true;
                    form.DialogResult = DialogResult.OK;
                    form.Close();
                }
                return;
            }

            string nextLabel = labelBox.Text.Trim();
            string nextDescription = descriptionBox.Text.Trim();
            if (string.IsNullOrWhiteSpace(nextLabel) || string.IsNullOrWhiteSpace(nextDescription))
            {
                MessageBox.Show(
                    L("Name and summary are required for custom modes.", "커스텀 모드는 이름과 요약이 필요합니다."),
                    L("Edit Mode", "모드 편집"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            if (RunRegistryAction(
                "upsert-custom-agent",
                "--type", type,
                "--label", nextLabel,
                "--description", nextDescription,
                "--prompt", promptBox.Text.Trim()
            ))
            {
                saved = true;
                form.DialogResult = DialogResult.OK;
                form.Close();
            }
        };
        form.Controls.Add(saveBtn);

        var cancelBtn = MakeDarkButton(L("Cancel", "취소"), 268, 372, 100, 32, BgButton, FgWhite);
        cancelBtn.Click += (s, e) => {
            form.DialogResult = DialogResult.Cancel;
            form.Close();
        };
        form.Controls.Add(cancelBtn);

        form.ShowDialog();
        return saved;
    }

    private int AddMinimalControlPanelTabs(int y, int btnWidth)
    {
        var tabs = new ModeChoice[] {
            new ModeChoice(L("Connect", "연결"), "connect"),
            new ModeChoice(L("Commands", "명령"), "commands"),
            new ModeChoice(L("Modes", "모드"), "agents")
        };

        int gap = 6;
        int tabWidth = (btnWidth - (gap * (tabs.Length - 1))) / tabs.Length;
        int x = 25;

        for (int i = 0; i < tabs.Length; i++)
        {
            string tabLabel = tabs[i].Label;
            string tabValue = tabs[i].Value;
            bool active = string.Equals(activeControlPanelTab, tabValue, StringComparison.OrdinalIgnoreCase);
            var tabBtn = MakeDarkButton(
                tabLabel,
                x,
                y,
                tabWidth,
                30,
                active ? BgSelected : BgButton,
                active ? Color.White : FgGray
            );
            tabBtn.FlatAppearance.BorderColor = active ? AccentBlue : SepColor;
            tabBtn.FlatAppearance.BorderSize = 1;
            tabBtn.Click += (s, ev) => {
                activeControlPanelTab = tabValue;
                RebuildControlPanel();
            };
            controlPanel.Controls.Add(tabBtn);

            if (active)
            {
                var activeBar = new Panel()
                {
                    Left = x,
                    Top = y - 2,
                    Width = tabWidth,
                    Height = 3,
                    BackColor = AccentBlue
                };
                controlPanel.Controls.Add(activeBar);
                activeBar.BringToFront();
                tabBtn.BringToFront();
            }
            x += tabWidth + gap;
        }

        return y + 42;
    }

    private void RebuildControlPanelMinimal()
    {
        if (controlPanel == null || controlPanel.IsDisposed) return;

        Point pos = controlPanel.Location;
        bool wasVisible = controlPanel.Visible;
        lastPanelRunning = IsRunning();

        controlPanel.SuspendLayout();
        controlPanel.Controls.Clear();

        bool running = IsRunning();
        bool hasEnv = IsEnvConfigured();

        if (!string.Equals(activeControlPanelTab, "connect", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(activeControlPanelTab, "commands", StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(activeControlPanelTab, "agents", StringComparison.OrdinalIgnoreCase))
        {
            activeControlPanelTab = "connect";
        }

        int viewWidth = Math.Max(420, controlPanel.ClientSize.Width);
        bool narrow = viewWidth < 760;
        int btnWidth = Math.Max(600, viewWidth - 50);
        int y = 20;

        string iconPngPath = Path.Combine(botDir, "docs", "icon-rounded.png");
        if (!narrow && File.Exists(iconPngPath))
        {
            var iconBox = new PictureBox()
            {
                Left = 25, Top = y, Width = 40, Height = 40,
                SizeMode = PictureBoxSizeMode.Zoom,
                BackColor = Color.Transparent
            };
            try { iconBox.Image = Image.FromFile(iconPngPath); } catch { }
            controlPanel.Controls.Add(iconBox);
        }

        controlPanel.Controls.Add(new Label()
        {
            Text = "Codex Discord Bot",
            Left = narrow ? 25 : 74, Top = y + 2,
            Width = 300, Height = 22,
            Font = UiFont(15f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        });

        controlPanel.Controls.Add(new Label()
        {
            Text = hasEnv
                ? (botStarting ? L("Starting", "시작 중") : (running ? L("Running", "실행 중") : L("Stopped", "중지됨")))
                : L("Open Settings to finish setup", "설정에서 초기 연결을 마무리하세요"),
            Left = narrow ? 25 : 74, Top = y + 24,
            Width = 360, Height = 16,
            Visible = narrow || !hasEnv,
            Font = UiFont(8.8f),
            ForeColor = hasEnv ? (running ? AccentGreen : FgGray) : AccentAmber,
            BackColor = Color.Transparent
        });

        if (!narrow)
        {
            var statusRail = new Panel()
            {
                Left = viewWidth - 210,
                Top = y + 4,
                Width = 120,
                Height = 28,
                BackColor = BgPanel
            };
            using (var path = RoundedRect(new Rectangle(0, 0, statusRail.Width, statusRail.Height), 6))
                statusRail.Region = new Region(path);
            statusRail.Controls.Add(new Label()
            {
                Text = botStarting
                    ? L("STARTING", "시작 중")
                    : running ? L("ONLINE", "실행 중") : L("OFFLINE", "중지"),
                Left = 12,
                Top = 7,
                Width = 96,
                Height = 14,
                Font = UiFont(8.8f, FontStyle.Bold),
                ForeColor = running ? AccentGreen : (botStarting ? AccentAmber : FgGray),
                BackColor = Color.Transparent
            });
            controlPanel.Controls.Add(statusRail);
        }

        var enBtn = new Label()
        {
            Text = "EN",
            Left = viewWidth - 78, Top = y + 6,
            Width = 24, Height = 22,
            TextAlign = ContentAlignment.MiddleCenter,
            Font = UiFont(8.8f, !isKorean ? FontStyle.Bold : FontStyle.Regular),
            ForeColor = !isKorean ? Color.White : FgDimGray,
            BackColor = !isKorean ? AccentBlue : BgButton,
            Cursor = Cursors.Hand
        };
        var krBtn = new Label()
        {
            Text = "KR",
            Left = viewWidth - 50, Top = y + 6,
            Width = 24, Height = 22,
            TextAlign = ContentAlignment.MiddleCenter,
            Font = UiFont(8.8f, isKorean ? FontStyle.Bold : FontStyle.Regular),
            ForeColor = isKorean ? Color.White : FgDimGray,
            BackColor = isKorean ? AccentBlue : BgButton,
            Cursor = Cursors.Hand
        };
        enBtn.Click += (s, ev) => { SetLanguage(false); RebuildControlPanel(); };
        krBtn.Click += (s, ev) => { SetLanguage(true); RebuildControlPanel(); };
        controlPanel.Controls.Add(enBtn);
        controlPanel.Controls.Add(krBtn);

        y += 58;
        controlPanel.Controls.Add(new Label() { Left = 25, Top = y, Width = btnWidth, Height = 1, BackColor = SepColor });
        y += 14;
        y = AddMinimalControlPanelTabs(y, btnWidth);

        bool useCompactFooter = false;
        if (useCompactFooter)
        {
            int footerButtonWidth = hasEnv ? (btnWidth - 10) / 2 : btnWidth;
            if (hasEnv)
            {
                if (botStarting)
                {
                    var startingBtn = MakeDarkButton(L("Starting...", "시작 중..."), 25, y, footerButtonWidth, 36, BgPanel, FgDimGray);
                    startingBtn.Enabled = false;
                    controlPanel.Controls.Add(startingBtn);
                }
                else if (running)
                {
                    var stopBtn = MakeDarkButton(L("Stop Bot", "봇 중지"), 25, y, footerButtonWidth, 36, Color.FromArgb(168, 88, 88), FgWhite);
                    stopBtn.Click += (s, ev) => { StopBot(null, null); RebuildControlPanel(); };
                    controlPanel.Controls.Add(stopBtn);
                }
                else
                {
                    var startBtn = MakeDarkButton(L("Start Bot", "봇 시작"), 25, y, footerButtonWidth, 36, Color.FromArgb(63, 111, 176), FgWhite);
                    startBtn.Click += (s, ev) => { StartBot(null, null); };
                    controlPanel.Controls.Add(startBtn);
                }
            }

            int settingsLeft = hasEnv ? 25 + footerButtonWidth + 10 : 25;
            int settingsWidth = hasEnv ? footerButtonWidth : btnWidth;
            var compactSettingsBtn = MakeDarkButton(L("Settings", "설정"), settingsLeft, y, settingsWidth, 36, Color.FromArgb(34, 45, 58), Color.FromArgb(216, 223, 232));
            compactSettingsBtn.Click += (s, ev) => {
                OpenSettings(null, null);
                UpdateStatus();
                BuildMenu();
            };
            controlPanel.Controls.Add(compactSettingsBtn);
            y += 44;
        }

        bool useCompactSetupRow = false;
        if (useCompactSetupRow)
        {
            int footerButtonWidth = hasEnv ? (btnWidth - 10) / 2 : btnWidth;
            if (hasEnv)
            {
                if (botStarting)
                {
                    var startingBtn = MakeDarkButton(L("Starting...", "시작 중..."), 25, y, footerButtonWidth, 36, BgPanel, FgDimGray);
                    startingBtn.Enabled = false;
                    controlPanel.Controls.Add(startingBtn);
                }
                else if (running)
                {
                    var stopBtn = MakeDarkButton(L("Stop Bot", "봇 중지"), 25, y, footerButtonWidth, 36, Color.FromArgb(168, 88, 88), FgWhite);
                    stopBtn.Click += (s, ev) => { StopBot(null, null); RebuildControlPanel(); };
                    controlPanel.Controls.Add(stopBtn);
                }
                else
                {
                    var startBtn = MakeDarkButton(L("Start Bot", "봇 시작"), 25, y, footerButtonWidth, 36, Color.FromArgb(63, 111, 176), FgWhite);
                    startBtn.Click += (s, ev) => { StartBot(null, null); };
                    controlPanel.Controls.Add(startBtn);
                }
            }

            int settingsLeft = hasEnv ? 25 + footerButtonWidth + 10 : 25;
            int settingsWidth = hasEnv ? footerButtonWidth : btnWidth;
            var compactSettingsBtn = MakeDarkButton(L("Settings", "설정"), settingsLeft, y, settingsWidth, 36, Color.FromArgb(34, 45, 58), Color.FromArgb(216, 223, 232));
            compactSettingsBtn.Click += (s, ev) => {
                OpenSettings(null, null);
                UpdateStatus();
                BuildMenu();
            };
            controlPanel.Controls.Add(compactSettingsBtn);
            y += 44;
        }

        if (!useCompactSetupRow && hasEnv)
        {
            y = string.Equals(activeControlPanelTab, "agents", StringComparison.OrdinalIgnoreCase)
                ? AddMinimalAgentCatalogPanel(y, btnWidth)
                : string.Equals(activeControlPanelTab, "commands", StringComparison.OrdinalIgnoreCase)
                    ? AddMinimalCommandCatalogPanel(y, btnWidth)
                    : AddMinimalWorkspaceConnectPanelV2(y, btnWidth);
        }
        else
        {
            var setupPanel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = 90, BackColor = BgPanel };
            using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, 90), 8))
                setupPanel.Region = new Region(path);
            setupPanel.Controls.Add(new Label()
            {
                Text = L("Settings is the only thing you need first.", "처음에는 설정만 하면 됩니다."),
                Left = 16, Top = 18, Width = btnWidth - 32, Height = 20,
                Font = UiFont(11f, FontStyle.Bold),
                ForeColor = FgWhite, BackColor = Color.Transparent
            });
            setupPanel.Controls.Add(new Label()
            {
                Text = L("Set Discord and Codex paths, then come back here.", "Discord와 Codex 경로를 설정한 뒤 다시 돌아오세요."),
                Left = 16, Top = 42, Width = btnWidth - 32, Height = 16,
                Font = UiFont(8.6f),
                ForeColor = FgGray, BackColor = Color.Transparent
            });
            controlPanel.Controls.Add(setupPanel);
            y += 102;
        }

        controlPanel.Controls.Add(new Label() { Left = 25, Top = y, Width = btnWidth, Height = 1, BackColor = SepColor });
        y += 14;

        bool useCompactActionRow = true;
        if (useCompactActionRow)
        {
            int footerButtonWidth = hasEnv ? (btnWidth - 10) / 2 : btnWidth;
            if (hasEnv)
            {
                if (botStarting)
                {
                    var startingBtn = MakeDarkButton(L("Starting...", "시작 중..."), 25, y, footerButtonWidth, 36, BgPanel, FgDimGray);
                    startingBtn.Enabled = false;
                    controlPanel.Controls.Add(startingBtn);
                }
                else if (running)
                {
                    var stopBtn = MakeDarkButton(L("Stop Bot", "봇 중지"), 25, y, footerButtonWidth, 36, Color.FromArgb(168, 88, 88), FgWhite);
                    stopBtn.Click += (s, ev) => { StopBot(null, null); RebuildControlPanel(); };
                    controlPanel.Controls.Add(stopBtn);
                }
                else
                {
                    var startBtn = MakeDarkButton(L("Start Bot", "봇 시작"), 25, y, footerButtonWidth, 36, Color.FromArgb(63, 111, 176), FgWhite);
                    startBtn.Click += (s, ev) => { StartBot(null, null); };
                    controlPanel.Controls.Add(startBtn);
                }
            }

            int settingsLeft = hasEnv ? 25 + footerButtonWidth + 10 : 25;
            int settingsWidth = hasEnv ? footerButtonWidth : btnWidth;
            var compactSettingsBtn = MakeDarkButton(L("Settings", "설정"), settingsLeft, y, settingsWidth, 36, Color.FromArgb(34, 45, 58), Color.FromArgb(216, 223, 232));
            compactSettingsBtn.Click += (s, ev) => {
                OpenSettings(null, null);
                UpdateStatus();
                BuildMenu();
            };
            controlPanel.Controls.Add(compactSettingsBtn);
            y += 44;
            goto FooterDone;
        }

        if (hasEnv)
        {
            if (botStarting)
            {
                var startingBtn = MakeDarkButton(L("Starting...", "시작 중..."), 25, y, btnWidth, 42, BgPanel, FgDimGray);
                startingBtn.Enabled = false;
                controlPanel.Controls.Add(startingBtn);
            }
            else if (running)
            {
                var stopBtn = MakeDarkButton(L("Stop Bot", "봇 중지"), 25, y, btnWidth, 42, BtnStop, Color.FromArgb(230, 120, 120));
                stopBtn.Click += (s, ev) => { StopBot(null, null); RebuildControlPanel(); };
                controlPanel.Controls.Add(stopBtn);
            }
            else
            {
                var startBtn = MakeDarkButton(L("Start Bot", "봇 시작"), 25, y, btnWidth, 42, BgButton, FgWhite);
                startBtn.Click += (s, ev) => { StartBot(null, null); };
                controlPanel.Controls.Add(startBtn);
            }
            y += 52;
        }

        var settingsBtn = MakeDarkButton(L("Settings", "설정"), 25, y, btnWidth, 42, BtnSettings, Color.FromArgb(100, 160, 240));
        settingsBtn.Click += (s, ev) => {
            OpenSettings(null, null);
            UpdateStatus();
            BuildMenu();
        };
        controlPanel.Controls.Add(settingsBtn);
        y += 52;

FooterDone:
        int desiredHeight = y + 35;
        int minHeight = 620;
        int maxHeight = Screen.PrimaryScreen.WorkingArea.Height - 40;
        controlPanel.AutoScrollMinSize = new Size(btnWidth + 50, y + 20);
        controlPanel.HorizontalScroll.Enabled = true;
        controlPanel.HorizontalScroll.Visible = true;
        controlPanel.VerticalScroll.Visible = true;
        if (!wasVisible)
            controlPanel.Height = Math.Min(Math.Max(minHeight, desiredHeight), maxHeight);
        lastControlPanelClientWidth = controlPanel.ClientSize.Width;

        if (wasVisible)
            controlPanel.Location = pos;

        controlPanel.ResumeLayout(true);
    }

    private string BuildChannelCardTitle(string channelId)
    {
        return string.IsNullOrWhiteSpace(channelId)
            ? L("Unassigned channel", "미지정 채널")
            : L("Channel", "채널") + " <#" + channelId + ">";
    }

    private string CompactProjectPath(string projectPath)
    {
        if (string.IsNullOrWhiteSpace(projectPath))
            return L("No folder selected", "폴더 미선택");

        try
        {
            string folderName = Path.GetFileName(projectPath.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
            if (string.IsNullOrWhiteSpace(folderName))
                return projectPath;
            return folderName + "  |  " + projectPath;
        }
        catch
        {
            return projectPath;
        }
    }

    private int AddChannelWorkspaceFocusPanel(int y, int btnWidth)
    {
        if (registrySnapshot == null)
            return AddCompactChannelListPanel(y, btnWidth);

        var summary = ToDictionary(registrySnapshot.ContainsKey("summary") ? registrySnapshot["summary"] : null);
        var registrations = ReadRegisteredChannels();
        int warningCount = 0;
        int.TryParse(ReadString(summary, "warningCount"), out warningCount);

        if (registrations.Count == 0)
        {
            selectedRegistryChannelId = "";
            return AddCompactChannelListPanel(y, btnWidth);
        }

        string filter = (channelFilterText ?? "").Trim().ToLowerInvariant();
        var filteredRegistrations = new List<Dictionary<string, object>>();
        foreach (var registration in registrations)
        {
            string channelId = ReadString(registration, "channelId");
            string registrationProjectPath = ReadString(registration, "projectPath");
            string agentType = ReadString(registration, "selectedAgentType");
            string haystack = (channelId + " " + registrationProjectPath + " " + FriendlyAgentMode(agentType)).ToLowerInvariant();
            if (string.IsNullOrWhiteSpace(filter) || haystack.Contains(filter))
                filteredRegistrations.Add(registration);
        }
        if (filteredRegistrations.Count == 0)
            filteredRegistrations = registrations;

        Dictionary<string, object> selectedRegistration = null;
        foreach (var registration in filteredRegistrations)
        {
            if (string.Equals(ReadString(registration, "channelId"), selectedRegistryChannelId, StringComparison.OrdinalIgnoreCase))
            {
                selectedRegistration = registration;
                break;
            }
        }
        if (selectedRegistration == null)
        {
            selectedRegistration = filteredRegistrations[0];
            selectedRegistryChannelId = ReadString(selectedRegistration, "channelId");
        }

        string selectedChannelId = ReadString(selectedRegistration, "channelId");
        string guildId = ReadString(selectedRegistration, "guildId");
        string projectPath = ReadString(selectedRegistration, "projectPath");
        string selectedAgentType = ReadString(selectedRegistration, "selectedAgentType");
        string sessionId = ReadString(selectedRegistration, "sessionId");
        string sessionStatus = ReadString(selectedRegistration, "sessionStatus");
        string lastActivity = ReadString(selectedRegistration, "lastActivity");
        bool autoApprove = ReadBool(selectedRegistration, "autoApprove");
        var warnings = ToObjectArray(selectedRegistration.ContainsKey("warnings") ? selectedRegistration["warnings"] : null);

        int shellHeight = warnings.Length > 0 ? 644 : 608;
        int sidebarWidth = Math.Min(296, Math.Max(250, btnWidth / 4));
        int mainLeft = sidebarWidth + 38;
        int mainWidth = btnWidth - sidebarWidth - 28;

        var shell = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = shellHeight, BackColor = Color.FromArgb(29, 31, 35) };
        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, shellHeight), 10))
            shell.Region = new Region(path);

        var sidebar = new Panel() { Left = 12, Top = 12, Width = sidebarWidth, Height = shellHeight - 24, BackColor = Color.FromArgb(26, 29, 34) };
        using (var path = RoundedRect(new Rectangle(0, 0, sidebarWidth, shellHeight - 24), 10))
            sidebar.Region = new Region(path);

        var sidebarTitle = new Label()
        {
            Text = L("Channels", "채널"),
            Left = 18, Top = 22, Width = sidebarWidth - 150, Height = 24,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        sidebar.Controls.Add(sidebarTitle);

        var newConnectionBtn = MakeDarkButton(L("New Connection", "새 연결"), sidebarWidth - 126, 18, 108, 30, AccentBlue, Color.White);
        newConnectionBtn.Click += (s, ev) => {
            activeControlPanelTab = "connect";
            RebuildControlPanel();
        };
        sidebar.Controls.Add(newConnectionBtn);

        var countLabel = new Label()
        {
            Text = filteredRegistrations.Count + L(" connected", "개 연결됨"),
            Left = 18, Top = 54, Width = sidebarWidth - 36, Height = 16,
            Font = UiFont(8.8f),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        };
        sidebar.Controls.Add(countLabel);

        var searchBox = new TextBox()
        {
            Left = 18, Top = 84, Width = sidebarWidth - 36, Height = 28,
            Text = channelFilterText ?? "",
            BackColor = Color.FromArgb(32, 35, 41),
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(9.5f)
        };
        searchBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, L("Search channels", "채널 검색"));
        };
        searchBox.TextChanged += (s, ev) => {
            var nextValue = searchBox.Text ?? "";
            if (string.Equals(nextValue, channelFilterText ?? "", StringComparison.Ordinal))
                return;
            channelFilterText = nextValue;
            RebuildControlPanel();
        };
        sidebar.Controls.Add(searchBox);

        var channelListPanel = new Panel()
        {
            Left = 14, Top = 124, Width = sidebarWidth - 28, Height = shellHeight - 204,
            AutoScroll = true,
            BackColor = Color.Transparent
        };

        int itemTop = 0;
        foreach (var registration in filteredRegistrations)
        {
            string itemChannelId = ReadString(registration, "channelId");
            string itemAgentType = ReadString(registration, "selectedAgentType");
            string itemProjectPath = ReadString(registration, "projectPath");
            var itemWarnings = ToObjectArray(registration.ContainsKey("warnings") ? registration["warnings"] : null);
            bool selected = string.Equals(itemChannelId, selectedRegistryChannelId, StringComparison.OrdinalIgnoreCase);

            string itemFolder = "";
            try { itemFolder = Path.GetFileName(itemProjectPath.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)); } catch { }
            if (string.IsNullOrWhiteSpace(itemFolder)) itemFolder = itemProjectPath;

            var item = new Panel()
            {
                Left = 0, Top = itemTop, Width = channelListPanel.Width - 18, Height = 68,
                BackColor = selected ? Color.FromArgb(41, 46, 55) : Color.FromArgb(30, 34, 40),
                Cursor = Cursors.Hand
            };
            using (var path = RoundedRect(new Rectangle(0, 0, item.Width, item.Height), 9))
                item.Region = new Region(path);

            var title = new Label()
            {
                Text = "# " + itemChannelId,
                Left = 14, Top = 12, Width = item.Width - 28, Height = 18,
                Font = UiFont(10.5f, FontStyle.Bold),
                ForeColor = FgWhite, BackColor = Color.Transparent,
                Cursor = Cursors.Hand
            };
            item.Controls.Add(title);

            var subtitle = new Label()
            {
                Text = itemWarnings.Length > 0
                    ? L("Needs check", "확인 필요") + "  |  " + itemFolder
                    : FriendlyAgentMode(itemAgentType) + "  |  " + itemFolder,
                Left = 14, Top = 36, Width = item.Width - 28, Height = 16,
                Font = UiFont(8.5f),
                ForeColor = itemWarnings.Length > 0 ? Color.FromArgb(255, 186, 73) : FgDimGray,
                BackColor = Color.Transparent,
                Cursor = Cursors.Hand
            };
            item.Controls.Add(subtitle);

            item.Height = 60;
            item.BackColor = selected ? BgSelected : BgDark;
            using (var itemPath = RoundedRect(new Rectangle(0, 0, item.Width, item.Height), 6))
                item.Region = new Region(itemPath);

            title.Top = 10;
            title.Width = item.Width - 114;
            title.Font = DataFont(10.0f, FontStyle.Bold);

            subtitle.Top = 34;
            subtitle.Width = item.Width - 28;
            subtitle.Font = UiFont(8.2f);

            if (selected)
            {
                var selectionBar = new Panel()
                {
                    Left = 0,
                    Top = 10,
                    Width = 4,
                    Height = item.Height - 20,
                    BackColor = AccentBlue
                };
                item.Controls.Add(selectionBar);
                selectionBar.BringToFront();
            }

            var itemState = new Label()
            {
                Text = itemWarnings.Length > 0 ? L("ALERT", "주의") : L("READY", "정상"),
                Left = item.Width - 90,
                Top = 11,
                Width = 74,
                Height = 14,
                TextAlign = ContentAlignment.MiddleRight,
                Font = DataFont(7.8f, FontStyle.Bold),
                ForeColor = itemWarnings.Length > 0 ? AccentAmber : AccentGreen,
                BackColor = Color.Transparent,
                Cursor = Cursors.Hand
            };
            item.Controls.Add(itemState);

            EventHandler selectHandler = (s, ev) => {
                if (string.Equals(itemChannelId, selectedRegistryChannelId, StringComparison.OrdinalIgnoreCase))
                    return;
                selectedRegistryChannelId = itemChannelId;
                RebuildControlPanel();
            };
            item.Click += selectHandler;
            title.Click += selectHandler;
            subtitle.Click += selectHandler;
            itemState.Click += selectHandler;

            channelListPanel.Controls.Add(item);
            itemTop += 66;
        }
        sidebar.Controls.Add(channelListPanel);

        var sidebarSettingsLink = new LinkLabel()
        {
            Text = L("Settings", "설정"),
            Left = 18, Top = shellHeight - 106, Width = 120, Height = 20,
            LinkColor = FgWhite,
            ActiveLinkColor = AccentBlue,
            VisitedLinkColor = FgWhite,
            Font = UiFont(10.2f),
            BackColor = Color.Transparent
        };
        sidebarSettingsLink.Click += (s, ev) => {
            OpenSettings(null, null);
            UpdateStatus();
            BuildMenu();
        };
        sidebar.Controls.Add(sidebarSettingsLink);

        var sidebarBottomLine = new Label() { Left = 18, Top = shellHeight - 74, Width = sidebarWidth - 36, Height = 1, BackColor = SepColor };
        sidebar.Controls.Add(sidebarBottomLine);

        var statusFooter = new Label()
        {
            Text = warningCount > 0
                ? L("Some channels need attention", "확인 필요한 채널이 있습니다")
                : L("All channels look healthy", "연결 상태가 안정적입니다"),
            Left = 18, Top = shellHeight - 54, Width = sidebarWidth - 36, Height = 16,
            Font = UiFont(8.4f),
            ForeColor = warningCount > 0 ? Color.FromArgb(255, 186, 73) : Color.FromArgb(124, 208, 122),
            BackColor = Color.Transparent
        };
        sidebar.Controls.Add(statusFooter);

        var versionFooter = new Label()
        {
            Text = L("Version ", "버전 ") + currentVersion,
            Left = 18, Top = shellHeight - 34, Width = sidebarWidth - 36, Height = 14,
            Font = UiFont(8.0f),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        };
        sidebar.Controls.Add(versionFooter);
        shell.Controls.Add(sidebar);

        var headerTitle = new Label()
        {
            Text = "# " + selectedChannelId,
            Left = mainLeft, Top = 28, Width = mainWidth - 40, Height = 40,
            Font = UiFont(24f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        shell.Controls.Add(headerTitle);

        var stateLabel = new Label()
        {
            Text = warnings.Length > 0 ? L("Needs attention", "확인 필요") : L("Connected", "연결됨"),
            Left = mainLeft, Top = 82, Width = 110, Height = 20,
            Font = UiFont(9.8f, FontStyle.Bold),
            ForeColor = warnings.Length > 0 ? Color.FromArgb(255, 186, 73) : Color.FromArgb(124, 208, 122),
            BackColor = Color.Transparent
        };
        shell.Controls.Add(stateLabel);

        var activityLabel = new Label()
        {
            Text = " | " + L("Last activity", "마지막 활동") + ": " + FormatRegistryTimestamp(lastActivity),
            Left = mainLeft + 100, Top = 83, Width = mainWidth - 140, Height = 18,
            Font = UiFont(9.4f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        shell.Controls.Add(activityLabel);

        var headerDivider = new Label() { Left = mainLeft, Top = 118, Width = mainWidth - 20, Height = 1, BackColor = SepColor };
        shell.Controls.Add(headerDivider);

        var folderLabel = new Label()
        {
            Text = L("Project Folder", "프로젝트 폴더"),
            Left = mainLeft, Top = 150, Width = 160, Height = 24,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        shell.Controls.Add(folderLabel);

        var folderBox = new TextBox()
        {
            Left = mainLeft + 170, Top = 146, Width = mainWidth - 330, Height = 30,
            Text = projectPath,
            BackColor = Color.FromArgb(32, 35, 41),
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(10.5f)
        };
        shell.Controls.Add(folderBox);

        var browseBtn = MakeDarkButton(L("Browse", "찾아보기"), mainLeft + mainWidth - 146, 144, 126, 34, Color.FromArgb(32, 35, 41), FgWhite);
        browseBtn.Click += (s, ev) => {
            using (var fbd = new FolderBrowserDialog())
            {
                if (!string.IsNullOrWhiteSpace(folderBox.Text) && Directory.Exists(folderBox.Text))
                    fbd.SelectedPath = folderBox.Text;
                if (fbd.ShowDialog() == DialogResult.OK)
                    folderBox.Text = fbd.SelectedPath;
            }
        };
        shell.Controls.Add(browseBtn);

        var agentLabel = new Label()
        {
            Text = L("Agent", "에이전트"),
            Left = mainLeft, Top = 214, Width = 160, Height = 24,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        shell.Controls.Add(agentLabel);

        var agentCombo = new ComboBox()
        {
            Left = mainLeft + 170, Top = 210, Width = mainWidth - 312, Height = 30,
            DropDownStyle = ComboBoxStyle.DropDownList,
            BackColor = Color.FromArgb(32, 35, 41),
            ForeColor = Color.White,
            Font = UiFont(10.5f)
        };
        foreach (var choice in BuildModeChoices())
            agentCombo.Items.Add(choice);
        SelectModeChoice(agentCombo, selectedAgentType);
        shell.Controls.Add(agentCombo);

        var manageAgentsLink = new LinkLabel()
        {
            Text = L("Manage list", "목록 관리"),
            Left = mainLeft + mainWidth - 108, Top = 214, Width = 88, Height = 20,
            LinkColor = AccentBlue,
            ActiveLinkColor = Color.FromArgb(141, 187, 255),
            VisitedLinkColor = AccentBlue,
            Font = UiFont(9.2f),
            BackColor = Color.Transparent
        };
        manageAgentsLink.Click += (s, ev) => {
            activeControlPanelTab = "agents";
            RebuildControlPanel();
        };
        shell.Controls.Add(manageAgentsLink);

        var metaPanel = new Panel() { Left = mainLeft, Top = 274, Width = mainWidth - 20, Height = 84, BackColor = Color.FromArgb(32, 35, 41) };
        using (var path = RoundedRect(new Rectangle(0, 0, metaPanel.Width, metaPanel.Height), 8))
            metaPanel.Region = new Region(path);
        shell.Controls.Add(metaPanel);

        var serverTitle = new Label()
        {
            Text = L("Server ID", "서버 ID"),
            Left = 18, Top = 16, Width = 120, Height = 18,
            Font = UiFont(8.8f, FontStyle.Bold),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        metaPanel.Controls.Add(serverTitle);

        var serverValue = new Label()
        {
            Text = guildId,
            Left = 18, Top = 42, Width = (metaPanel.Width / 2) - 30, Height = 20,
            Font = UiFont(12.5f),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        metaPanel.Controls.Add(serverValue);

        var metaDivider = new Label() { Left = metaPanel.Width / 2, Top = 18, Width = 1, Height = 48, BackColor = SepColor };
        metaPanel.Controls.Add(metaDivider);

        var channelTitle = new Label()
        {
            Text = L("Channel ID", "채널 ID"),
            Left = (metaPanel.Width / 2) + 22, Top = 16, Width = 120, Height = 18,
            Font = UiFont(8.8f, FontStyle.Bold),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        metaPanel.Controls.Add(channelTitle);

        var channelValue = new Label()
        {
            Text = selectedChannelId,
            Left = (metaPanel.Width / 2) + 22, Top = 42, Width = (metaPanel.Width / 2) - 40, Height = 20,
            Font = UiFont(12.5f),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        metaPanel.Controls.Add(channelValue);

        var sessionTitle = new Label()
        {
            Text = L("Session Status", "세션 상태"),
            Left = mainLeft, Top = 394, Width = 160, Height = 24,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        shell.Controls.Add(sessionTitle);

        var sessionLabel = new Label()
        {
            Text = BuildStoredSessionSummary(sessionId, sessionStatus, lastActivity),
            Left = mainLeft + 170, Top = 396, Width = mainWidth - 190, Height = 22,
            Font = UiFont(10.2f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        shell.Controls.Add(sessionLabel);

        var sessionDivider = new Label() { Left = mainLeft, Top = 434, Width = mainWidth - 20, Height = 1, BackColor = SepColor };
        shell.Controls.Add(sessionDivider);

        var autoTitle = new Label()
        {
            Text = L("Auto-approve", "자동 승인"),
            Left = mainLeft, Top = 458, Width = 160, Height = 24,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        shell.Controls.Add(autoTitle);

        var autoCheck = new CheckBox()
        {
            Text = autoApprove ? L("Enabled", "켜짐") : L("Disabled", "꺼짐"),
            Left = mainLeft + mainWidth - 150, Top = 460, Width = 130, Height = 22,
            Font = UiFont(9.8f),
            ForeColor = FgWhite, BackColor = Color.Transparent,
            Checked = autoApprove
        };
        autoCheck.CheckedChanged += (s, ev) => {
            autoCheck.Text = autoCheck.Checked ? L("Enabled", "켜짐") : L("Disabled", "꺼짐");
            RunRegistryAction("set-auto-approve", "--channel-id", selectedChannelId, "--value", autoCheck.Checked ? "1" : "0");
        };
        shell.Controls.Add(autoCheck);

        var autoDivider = new Label() { Left = mainLeft, Top = 500, Width = mainWidth - 20, Height = 1, BackColor = SepColor };
        shell.Controls.Add(autoDivider);

        int actionTop = 548;
        if (warnings.Length > 0)
        {
            var warningLabel = new Label()
            {
                Text = L("Needs attention", "확인 필요") + ": " + Convert.ToString(warnings[0]),
                Left = mainLeft, Top = 520, Width = mainWidth - 40, Height = 22,
                Font = UiFont(10.2f),
                ForeColor = Color.FromArgb(255, 186, 73), BackColor = Color.Transparent
            };
            shell.Controls.Add(warningLabel);
            actionTop = 558;
        }

        var saveBtn = MakeDarkButton(L("Save Changes", "변경 저장"), mainLeft, actionTop, 154, 38, AccentBlue, Color.White);
        saveBtn.Click += (s, ev) => {
            string nextProjectPath = folderBox.Text.Trim();
            if (string.IsNullOrWhiteSpace(nextProjectPath) || !Directory.Exists(nextProjectPath))
            {
                MessageBox.Show(
                    L("Project Folder does not exist:\n", "프로젝트 폴더가 없습니다:\n") + nextProjectPath,
                    L("Channel Workspace", "채널 작업공간"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            var selectedChoice = agentCombo.SelectedItem as ModeChoice;
            string selectedMode = selectedChoice == null ? "" : selectedChoice.Value;
            bool success = RunRegistryAction(
                "connect-workspace",
                "--channel-id", selectedChannelId,
                "--guild-id", guildId,
                "--project-path", nextProjectPath,
                "--agent-type", string.IsNullOrWhiteSpace(selectedMode) ? "generic" : selectedMode,
                "--fresh-session", "false"
            );
            if (success)
            {
                selectedRegistryChannelId = selectedChannelId;
                RebuildControlPanel();
            }
        };
        shell.Controls.Add(saveBtn);

        var resetBtn = MakeDarkButton(ResetNextSessionLabel(), mainLeft + 170, actionTop, 160, 38, Color.FromArgb(52, 56, 63), FgWhite);
        resetBtn.Click += (s, ev) => {
            var confirm = MessageBox.Show(
                BuildResetNextSessionPrompt(false),
                ResetNextSessionLabel(),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question
            );
            if (confirm == DialogResult.Yes && RunRegistryAction("clear-session", "--channel-id", selectedChannelId))
                RebuildControlPanel();
        };
        shell.Controls.Add(resetBtn);

        var removeLink = new LinkLabel()
        {
            Text = L("Remove connection", "연결 해제"),
            Left = mainLeft + 352, Top = actionTop + 10, Width = 124, Height = 20,
            LinkColor = Color.FromArgb(236, 138, 138),
            ActiveLinkColor = Color.FromArgb(255, 190, 190),
            VisitedLinkColor = Color.FromArgb(236, 138, 138),
            Font = UiFont(9.2f),
            BackColor = Color.Transparent
        };
        removeLink.Click += (s, ev) => {
            var confirm = MessageBox.Show(
                BuildRemoveChannelPrompt(),
                RemoveChannelLabel(),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning
            );
            if (confirm == DialogResult.Yes && RunRegistryAction("remove-registration", "--channel-id", selectedChannelId))
            {
                selectedRegistryChannelId = "";
                RebuildControlPanel();
            }
        };
        shell.Controls.Add(removeLink);

        shell.BackColor = BgPanel;
        sidebar.BackColor = BgRaised;
        channelListPanel.Height = shellHeight - 224;

        sidebarTitle.Left = 18;
        sidebarTitle.Top = 20;
        sidebarTitle.Width = sidebarWidth - 150;
        sidebarTitle.Font = UiFont(13.2f, FontStyle.Bold);

        countLabel.Top = 54;
        countLabel.Height = 14;
        countLabel.Font = UiFont(8.2f);

        searchBox.Top = 84;
        searchBox.Height = 30;
        searchBox.BackColor = BgDark;
        searchBox.Font = UiFont(9.4f);

        sidebarSettingsLink.Top = shellHeight - 110;
        sidebarSettingsLink.Font = UiFont(8.8f);
        sidebarBottomLine.Top = shellHeight - 78;
        statusFooter.Top = shellHeight - 58;
        statusFooter.Font = UiFont(8.2f);
        versionFooter.Top = shellHeight - 38;
        versionFooter.Font = DataFont(8.0f);

        var selectedHeader = new Label()
        {
            Text = L("Selected channel", "선택된 채널"),
            Left = mainLeft,
            Top = 24,
            Width = 140,
            Height = 14,
            Font = UiFont(8.2f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        };
        shell.Controls.Add(selectedHeader);

        headerTitle.Top = 40;
        headerTitle.Width = mainWidth - 220;
        headerTitle.Height = 28;
        headerTitle.Font = DataFont(19.5f, FontStyle.Bold);

        stateLabel.Top = 42;
        stateLabel.Left = mainLeft + mainWidth - 138;
        stateLabel.Width = 118;
        stateLabel.TextAlign = ContentAlignment.MiddleRight;
        stateLabel.Font = DataFont(8.8f, FontStyle.Bold);

        activityLabel.Text = L("Last activity", "최근 활동") + ": " + FormatRegistryTimestamp(lastActivity);
        activityLabel.Left = mainLeft;
        activityLabel.Top = 74;
        activityLabel.Width = mainWidth - 20;
        activityLabel.Height = 16;
        activityLabel.Font = UiFont(8.8f);

        headerDivider.Top = 104;

        var bindingPanel = new Panel()
        {
            Left = mainLeft,
            Top = 126,
            Width = mainWidth - 20,
            Height = 152,
            BackColor = BgRaised
        };
        using (var bindingPath = RoundedRect(new Rectangle(0, 0, bindingPanel.Width, bindingPanel.Height), 6))
            bindingPanel.Region = new Region(bindingPath);
        shell.Controls.Add(bindingPanel);

        shell.Controls.Remove(folderLabel);
        shell.Controls.Remove(folderBox);
        shell.Controls.Remove(browseBtn);
        shell.Controls.Remove(agentLabel);
        shell.Controls.Remove(agentCombo);
        shell.Controls.Remove(manageAgentsLink);
        bindingPanel.Controls.Add(folderLabel);
        bindingPanel.Controls.Add(folderBox);
        bindingPanel.Controls.Add(browseBtn);
        bindingPanel.Controls.Add(agentLabel);
        bindingPanel.Controls.Add(agentCombo);
        bindingPanel.Controls.Add(manageAgentsLink);

        var bindingHeading = new Label()
        {
            Text = L("WORKSPACE BINDING", "워크스페이스 연결"),
            Left = 18,
            Top = 12,
            Width = 200,
            Height = 14,
            Font = DataFont(8.0f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        };
        bindingPanel.Controls.Add(bindingHeading);

        folderLabel.Text = L("Project Folder", "프로젝트 폴더");
        folderLabel.Left = 18;
        folderLabel.Top = 38;
        folderLabel.Width = 150;
        folderLabel.Height = 14;
        folderLabel.Font = UiFont(8.2f, FontStyle.Bold);
        folderLabel.ForeColor = FgDimGray;

        folderBox.Left = 18;
        folderBox.Top = 56;
        folderBox.Width = bindingPanel.Width - 160;
        folderBox.Height = 32;
        folderBox.BackColor = BgDark;
        folderBox.Font = UiFont(10.0f);

        browseBtn.Text = L("Browse", "찾아보기");
        browseBtn.Left = bindingPanel.Width - 124;
        browseBtn.Top = 54;
        browseBtn.Width = 106;
        browseBtn.Height = 34;

        agentLabel.Text = L("Assigned Mode", "지정 모드");
        agentLabel.Left = 18;
        agentLabel.Top = 96;
        agentLabel.Width = 140;
        agentLabel.Height = 14;
        agentLabel.Font = UiFont(8.2f, FontStyle.Bold);
        agentLabel.ForeColor = FgDimGray;

        agentCombo.Left = 18;
        agentCombo.Top = 114;
        agentCombo.Width = bindingPanel.Width - 146;
        agentCombo.Height = 30;
        agentCombo.BackColor = BgDark;
        agentCombo.Font = UiFont(10.0f);

        manageAgentsLink.Text = L("Manage list", "목록 관리");
        manageAgentsLink.Left = bindingPanel.Width - 104;
        manageAgentsLink.Top = 120;
        manageAgentsLink.Width = 84;
        manageAgentsLink.Font = UiFont(8.8f);

        metaPanel.Left = mainLeft;
        metaPanel.Top = 294;
        metaPanel.Width = mainWidth - 20;
        metaPanel.Height = 144;
        metaPanel.BackColor = BgRaised;
        using (var metaPath = RoundedRect(new Rectangle(0, 0, metaPanel.Width, metaPanel.Height), 6))
            metaPanel.Region = new Region(metaPath);

        var runtimeHeading = new Label()
        {
            Text = L("RUNTIME + SESSION", "런타임 + 세션"),
            Left = 18,
            Top = 12,
            Width = 200,
            Height = 14,
            Font = DataFont(8.0f, FontStyle.Bold),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        };
        metaPanel.Controls.Add(runtimeHeading);

        serverTitle.Top = 38;
        serverTitle.Left = 18;
        serverTitle.Height = 14;
        serverTitle.Font = UiFont(8.2f, FontStyle.Bold);
        serverTitle.ForeColor = FgDimGray;

        serverValue.Top = 56;
        serverValue.Left = 18;
        serverValue.Height = 18;
        serverValue.Font = DataFont(10.2f, FontStyle.Bold);

        metaDivider.Top = 40;
        metaDivider.Height = 36;

        channelTitle.Top = 38;
        channelTitle.Left = (metaPanel.Width / 2) + 22;
        channelTitle.Height = 14;
        channelTitle.Font = UiFont(8.2f, FontStyle.Bold);
        channelTitle.ForeColor = FgDimGray;

        channelValue.Top = 56;
        channelValue.Left = (metaPanel.Width / 2) + 22;
        channelValue.Height = 18;
        channelValue.Font = DataFont(10.2f, FontStyle.Bold);

        shell.Controls.Remove(sessionTitle);
        shell.Controls.Remove(sessionLabel);
        shell.Controls.Remove(autoTitle);
        shell.Controls.Remove(autoCheck);
        shell.Controls.Remove(sessionDivider);
        shell.Controls.Remove(autoDivider);
        metaPanel.Controls.Add(sessionTitle);
        metaPanel.Controls.Add(sessionLabel);
        metaPanel.Controls.Add(autoTitle);
        metaPanel.Controls.Add(autoCheck);

        sessionTitle.Text = L("Session", "세션");
        sessionTitle.Left = 18;
        sessionTitle.Top = 92;
        sessionTitle.Width = 120;
        sessionTitle.Height = 14;
        sessionTitle.Font = UiFont(8.2f, FontStyle.Bold);
        sessionTitle.ForeColor = FgDimGray;

        sessionLabel.Left = 18;
        sessionLabel.Top = 110;
        sessionLabel.Width = metaPanel.Width - 220;
        sessionLabel.Height = 18;
        sessionLabel.Font = UiFont(9.4f);

        autoTitle.Text = L("Auto-approve", "자동 승인");
        autoTitle.Left = metaPanel.Width - 180;
        autoTitle.Top = 92;
        autoTitle.Width = 160;
        autoTitle.Height = 14;
        autoTitle.Font = UiFont(8.2f, FontStyle.Bold);
        autoTitle.ForeColor = FgDimGray;

        autoCheck.Left = metaPanel.Width - 180;
        autoCheck.Top = 108;
        autoCheck.Width = 162;
        autoCheck.Height = 20;
        autoCheck.Font = UiFont(8.8f);
        autoCheck.Text = autoCheck.Checked ? L("Auto-approve ON", "자동 승인 ON") : L("Auto-approve OFF", "자동 승인 OFF");
        autoCheck.CheckedChanged += (s, ev) => {
            autoCheck.Text = autoCheck.Checked ? L("Auto-approve ON", "자동 승인 ON") : L("Auto-approve OFF", "자동 승인 OFF");
        };

        int detailActionTop = warnings.Length > 0 ? 554 : 506;
        if (warnings.Length == 0)
        {
            var infoPanel = new Panel()
            {
                Left = mainLeft,
                Top = 458,
                Width = mainWidth - 20,
                Height = 34,
                BackColor = BgRaised
            };
            using (var infoPath = RoundedRect(new Rectangle(0, 0, infoPanel.Width, infoPanel.Height), 6))
                infoPanel.Region = new Region(infoPath);

            var infoLabel = new Label()
            {
                Text = L("Editing here updates the saved channel binding. Running work keeps going until the next Discord turn.", "여기서 바꾸는 값은 저장된 채널 연결만 바꿉니다. 현재 작업은 다음 디스코드 턴 전까지 계속됩니다."),
                Left = 14,
                Top = 10,
                Width = infoPanel.Width - 28,
                Height = 14,
                Font = UiFont(8.2f),
                ForeColor = FgGray,
                BackColor = Color.Transparent
            };
            infoPanel.Controls.Add(infoLabel);
            shell.Controls.Add(infoPanel);
        }

        saveBtn.Text = L("Save Changes", "변경 저장");
        saveBtn.Left = mainLeft;
        saveBtn.Top = detailActionTop;
        saveBtn.Width = 148;
        saveBtn.Height = 38;

        var openFolderBtn = MakeDarkButton(L("Open Folder", "폴더 열기"), mainLeft + 162, detailActionTop, 126, 38, BgButton, FgWhite);
        openFolderBtn.Click += (s, ev) => { try { Process.Start("explorer.exe", QuoteArg(projectPath)); } catch { } };
        shell.Controls.Add(openFolderBtn);

        resetBtn.Left = mainLeft + 302;
        resetBtn.Top = detailActionTop;
        resetBtn.Width = 160;
        resetBtn.Height = 38;

        removeLink.Text = RemoveChannelLabel();
        removeLink.Left = mainLeft + 478;
        removeLink.Top = detailActionTop + 10;
        removeLink.Width = 120;
        removeLink.Height = 18;
        removeLink.Font = UiFont(9.0f);

        controlPanel.Controls.Add(shell);
        return y + shellHeight + 10;
    }

    private int AddChannelWorkspaceManagerPanel(int y, int btnWidth)
    {
        if (registrySnapshot == null)
        {
            return AddCompactChannelListPanel(y, btnWidth);
        }

        var summary = ToDictionary(registrySnapshot.ContainsKey("summary") ? registrySnapshot["summary"] : null);
        var registrations = ReadRegisteredChannels();
        int warningCount = 0;
        int.TryParse(ReadString(summary, "warningCount"), out warningCount);

        if (registrations.Count == 0)
        {
            selectedRegistryChannelId = "";
            return AddCompactChannelListPanel(y, btnWidth);
        }

        string filter = (channelFilterText ?? "").Trim();
        var filteredRegistrations = new List<Dictionary<string, object>>();
        foreach (var registration in registrations)
        {
            string channelId = ReadString(registration, "channelId");
            string registrationProjectPath = ReadString(registration, "projectPath");
            string agentType = ReadString(registration, "selectedAgentType");
            string haystack = (channelId + " " + registrationProjectPath + " " + FriendlyAgentMode(agentType)).ToLowerInvariant();
            if (string.IsNullOrWhiteSpace(filter) || haystack.Contains(filter.ToLowerInvariant()))
                filteredRegistrations.Add(registration);
        }
        if (filteredRegistrations.Count == 0)
            filteredRegistrations = registrations;

        Dictionary<string, object> selectedRegistration = null;
        foreach (var registration in filteredRegistrations)
        {
            if (string.Equals(ReadString(registration, "channelId"), selectedRegistryChannelId, StringComparison.OrdinalIgnoreCase))
            {
                selectedRegistration = registration;
                break;
            }
        }
        if (selectedRegistration == null)
        {
            selectedRegistration = filteredRegistrations[0];
            selectedRegistryChannelId = ReadString(selectedRegistration, "channelId");
        }

        string selectedChannelId = ReadString(selectedRegistration, "channelId");
        string guildId = ReadString(selectedRegistration, "guildId");
        string projectPath = ReadString(selectedRegistration, "projectPath");
        string selectedAgentType = ReadString(selectedRegistration, "selectedAgentType");
        string sessionId = ReadString(selectedRegistration, "sessionId");
        string sessionStatus = ReadString(selectedRegistration, "sessionStatus");
        string lastActivity = ReadString(selectedRegistration, "lastActivity");
        bool autoApprove = ReadBool(selectedRegistration, "autoApprove");
        var warnings = ToObjectArray(selectedRegistration.ContainsKey("warnings") ? selectedRegistration["warnings"] : null);

        int shellHeight = warnings.Length > 0 ? 640 : 604;
        int sidebarWidth = Math.Min(300, Math.Max(250, btnWidth / 4));
        int mainLeft = sidebarWidth + 37;
        int mainWidth = btnWidth - sidebarWidth - 26;

        var shell = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = shellHeight, BackColor = Color.FromArgb(30, 32, 36) };
        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, shellHeight), 10))
            shell.Region = new Region(path);

        var sidebar = new Panel() { Left = 12, Top = 12, Width = sidebarWidth, Height = shellHeight - 24, BackColor = Color.FromArgb(26, 29, 34) };
        using (var path = RoundedRect(new Rectangle(0, 0, sidebarWidth, shellHeight - 24), 10))
            sidebar.Region = new Region(path);

        var sidebarTitle = new Label()
        {
            Text = L("Channels", "채널"),
            Left = 18, Top = 22, Width = sidebarWidth - 36, Height = 24,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        sidebar.Controls.Add(sidebarTitle);

        var countLabel = new Label()
        {
            Text = filteredRegistrations.Count + L(" connected", "개 연결됨"),
            Left = 18, Top = 54, Width = sidebarWidth - 36, Height = 16,
            Font = UiFont(8.8f),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        };
        sidebar.Controls.Add(countLabel);

        var newConnectionBtn = MakeDarkButton(L("New Connection", "새 연결"), sidebarWidth - 126, 18, 108, 30, AccentBlue, Color.White);
        newConnectionBtn.Click += (s, ev) => {
            activeControlPanelTab = "connect";
            RebuildControlPanel();
        };
        sidebar.Controls.Add(newConnectionBtn);

        var searchBox = new TextBox()
        {
            Left = 18, Top = 84, Width = sidebarWidth - 36, Height = 28,
            Text = channelFilterText ?? "",
            BackColor = Color.FromArgb(32, 35, 41),
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(9.5f)
        };
        searchBox.HandleCreated += (s, e) => {
            SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, L("Search channels", "채널 검색"));
        };
        searchBox.TextChanged += (s, ev) => {
            var nextValue = searchBox.Text ?? "";
            if (string.Equals(nextValue, channelFilterText ?? "", StringComparison.Ordinal))
                return;
            channelFilterText = nextValue;
            RebuildControlPanel();
        };
        sidebar.Controls.Add(searchBox);

        var channelListPanel = new Panel()
        {
            Left = 14, Top = 124, Width = sidebarWidth - 28, Height = shellHeight - 248,
            AutoScroll = true,
            BackColor = Color.Transparent
        };
        int itemTop = 0;
        foreach (var registration in filteredRegistrations)
        {
            string itemChannelId = ReadString(registration, "channelId");
            string itemAgentType = ReadString(registration, "selectedAgentType");
            string itemProjectPath = ReadString(registration, "projectPath");
            var itemWarnings = ToObjectArray(registration.ContainsKey("warnings") ? registration["warnings"] : null);
            bool selected = string.Equals(itemChannelId, selectedRegistryChannelId, StringComparison.OrdinalIgnoreCase);
            string itemFolder = "";
            try { itemFolder = Path.GetFileName(itemProjectPath.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar)); } catch { }
            if (string.IsNullOrWhiteSpace(itemFolder)) itemFolder = itemProjectPath;

            var item = new Panel()
            {
                Left = 0, Top = itemTop, Width = channelListPanel.Width - 18, Height = 68,
                BackColor = selected ? Color.FromArgb(41, 46, 55) : Color.FromArgb(30, 34, 40),
                Cursor = Cursors.Hand
            };
            using (var path = RoundedRect(new Rectangle(0, 0, item.Width, item.Height), 9))
                item.Region = new Region(path);

            var title = new Label()
            {
                Text = "# " + itemChannelId,
                Left = 14, Top = 12, Width = item.Width - 28, Height = 18,
                Font = UiFont(10.5f, FontStyle.Bold),
                ForeColor = FgWhite, BackColor = Color.Transparent,
                Cursor = Cursors.Hand
            };
            item.Controls.Add(title);

            var subtitle = new Label()
            {
                Text = itemWarnings.Length > 0
                    ? L("확인 필요", "확인 필요") + "  |  " + itemFolder
                    : FriendlyAgentMode(itemAgentType) + "  |  " + itemFolder,
                Left = 14, Top = 36, Width = item.Width - 28, Height = 16,
                Font = UiFont(8.5f),
                ForeColor = itemWarnings.Length > 0 ? Color.FromArgb(255, 186, 73) : FgDimGray,
                BackColor = Color.Transparent,
                Cursor = Cursors.Hand
            };
            item.Controls.Add(subtitle);

            EventHandler selectHandler = (s, ev) => {
                if (string.Equals(itemChannelId, selectedRegistryChannelId, StringComparison.OrdinalIgnoreCase))
                    return;
                selectedRegistryChannelId = itemChannelId;
                RebuildControlPanel();
            };
            item.Click += selectHandler;
            title.Click += selectHandler;
            subtitle.Click += selectHandler;

            channelListPanel.Controls.Add(item);
            itemTop += 76;
        }
        sidebar.Controls.Add(channelListPanel);

        var sidebarSep = new Label() { Left = 18, Top = shellHeight - 118, Width = sidebarWidth - 36, Height = 1, BackColor = SepColor };
        sidebar.Controls.Add(sidebarSep);

        var settingsBtn = MakeDarkButton(L("Settings", "설정"), 18, shellHeight - 98, sidebarWidth - 36, 34, Color.FromArgb(32, 35, 41), FgWhite);
        settingsBtn.Click += (s, ev) => {
            OpenSettings(null, null);
            UpdateStatus();
            BuildMenu();
        };
        sidebar.Controls.Add(settingsBtn);

        var statusFooter = new Label()
        {
            Text = warningCount > 0
                ? L("Some channels need attention", "확인 필요한 채널이 있습니다")
                : L("All channels look healthy", "연결 상태가 안정적입니다"),
            Left = 18, Top = shellHeight - 58, Width = sidebarWidth - 36, Height = 16,
            Font = UiFont(8.5f),
            ForeColor = warningCount > 0 ? Color.FromArgb(255, 186, 73) : Color.FromArgb(124, 208, 122),
            BackColor = Color.Transparent
        };
        sidebar.Controls.Add(statusFooter);

        shell.Controls.Add(sidebar);

        var headerTitle = new Label()
        {
            Text = "# " + selectedChannelId,
            Left = mainLeft, Top = 28, Width = mainWidth - 170, Height = 42,
            Font = UiFont(24f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        shell.Controls.Add(headerTitle);

        var stateLabel = new Label()
        {
            Text = warnings.Length > 0 ? L("Needs attention", "확인 필요") : L("Connected", "연결됨"),
            Left = mainLeft, Top = 82, Width = 100, Height = 20,
            Font = UiFont(9.8f, FontStyle.Bold),
            ForeColor = warnings.Length > 0 ? Color.FromArgb(255, 186, 73) : Color.FromArgb(124, 208, 122),
            BackColor = Color.Transparent
        };
        shell.Controls.Add(stateLabel);

        var activityLabel = new Label()
        {
            Text = " | " + L("Last activity", "마지막 활동") + ": " + FormatRegistryTimestamp(lastActivity),
            Left = mainLeft + 96, Top = 83, Width = mainWidth - 250, Height = 18,
            Font = UiFont(9.4f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        shell.Controls.Add(activityLabel);

        var connectTopBtn = MakeDarkButton(L("New Connection", "새 연결"), btnWidth - 150, 28, 112, 34, AccentBlue, Color.White);
        connectTopBtn.Click += (s, ev) => {
            activeControlPanelTab = "connect";
            RebuildControlPanel();
        };
        shell.Controls.Add(connectTopBtn);

        var headerDivider = new Label() { Left = mainLeft, Top = 118, Width = mainWidth - 20, Height = 1, BackColor = SepColor };
        shell.Controls.Add(headerDivider);

        var folderLabel = new Label()
        {
            Text = L("Project Folder", "프로젝트 폴더"),
            Left = mainLeft, Top = 150, Width = 160, Height = 24,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        shell.Controls.Add(folderLabel);

        var folderBox = new TextBox()
        {
            Left = mainLeft + 170, Top = 146, Width = mainWidth - 330, Height = 30,
            Text = projectPath,
            BackColor = Color.FromArgb(32, 35, 41),
            ForeColor = Color.White,
            BorderStyle = BorderStyle.FixedSingle,
            Font = UiFont(10.5f)
        };
        shell.Controls.Add(folderBox);

        var browseBtn = MakeDarkButton(L("Browse", "찾아보기"), mainLeft + mainWidth - 146, 144, 126, 34, Color.FromArgb(32, 35, 41), FgWhite);
        browseBtn.Click += (s, ev) => {
            using (var fbd = new FolderBrowserDialog())
            {
                if (!string.IsNullOrWhiteSpace(folderBox.Text) && Directory.Exists(folderBox.Text))
                    fbd.SelectedPath = folderBox.Text;
                if (fbd.ShowDialog() == DialogResult.OK)
                    folderBox.Text = fbd.SelectedPath;
            }
        };
        shell.Controls.Add(browseBtn);

        var agentLabel = new Label()
        {
            Text = L("Agent", "에이전트"),
            Left = mainLeft, Top = 214, Width = 160, Height = 24,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        shell.Controls.Add(agentLabel);

        var agentCombo = new ComboBox()
        {
            Left = mainLeft + 170, Top = 210, Width = mainWidth - 390, Height = 30,
            DropDownStyle = ComboBoxStyle.DropDownList,
            BackColor = Color.FromArgb(32, 35, 41),
            ForeColor = Color.White,
            Font = UiFont(10.5f)
        };
        foreach (var choice in BuildModeChoices())
            agentCombo.Items.Add(choice);
        SelectModeChoice(agentCombo, selectedAgentType);
        shell.Controls.Add(agentCombo);

        var manageAgentsBtn = MakeDarkButton(L("Manage Agents", "에이전트 관리"), mainLeft + mainWidth - 146, 208, 126, 34, Color.FromArgb(32, 35, 41), AccentBlue);
        manageAgentsBtn.Click += (s, ev) => {
            activeControlPanelTab = "agents";
            RebuildControlPanel();
        };
        shell.Controls.Add(manageAgentsBtn);

        var metaPanel = new Panel() { Left = mainLeft, Top = 274, Width = mainWidth - 20, Height = 84, BackColor = Color.FromArgb(32, 35, 41) };
        using (var path = RoundedRect(new Rectangle(0, 0, metaPanel.Width, metaPanel.Height), 8))
            metaPanel.Region = new Region(path);
        shell.Controls.Add(metaPanel);

        var serverTitle = new Label()
        {
            Text = L("Server ID", "서버 ID"),
            Left = 18, Top = 16, Width = 120, Height = 18,
            Font = UiFont(8.8f, FontStyle.Bold),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        metaPanel.Controls.Add(serverTitle);

        var serverValue = new Label()
        {
            Text = guildId,
            Left = 18, Top = 42, Width = (metaPanel.Width / 2) - 30, Height = 20,
            Font = UiFont(12.5f),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        metaPanel.Controls.Add(serverValue);

        var metaDivider = new Label() { Left = metaPanel.Width / 2, Top = 18, Width = 1, Height = 48, BackColor = SepColor };
        metaPanel.Controls.Add(metaDivider);

        var channelTitle = new Label()
        {
            Text = L("Channel ID", "채널 ID"),
            Left = (metaPanel.Width / 2) + 22, Top = 16, Width = 120, Height = 18,
            Font = UiFont(8.8f, FontStyle.Bold),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        metaPanel.Controls.Add(channelTitle);

        var channelValue = new Label()
        {
            Text = selectedChannelId,
            Left = (metaPanel.Width / 2) + 22, Top = 42, Width = (metaPanel.Width / 2) - 40, Height = 20,
            Font = UiFont(12.5f),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        metaPanel.Controls.Add(channelValue);

        var sessionTitle = new Label()
        {
            Text = L("Session Status", "세션 상태"),
            Left = mainLeft, Top = 394, Width = 160, Height = 24,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        shell.Controls.Add(sessionTitle);

        var sessionLabel = new Label()
        {
            Text = BuildStoredSessionSummary(sessionId, sessionStatus, lastActivity),
            Left = mainLeft + 170, Top = 396, Width = mainWidth - 190, Height = 22,
            Font = UiFont(10.2f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        shell.Controls.Add(sessionLabel);

        var sessionDivider = new Label() { Left = mainLeft, Top = 434, Width = mainWidth - 20, Height = 1, BackColor = SepColor };
        shell.Controls.Add(sessionDivider);

        var autoTitle = new Label()
        {
            Text = L("Auto-approve", "자동 승인"),
            Left = mainLeft, Top = 458, Width = 160, Height = 24,
            Font = UiFont(14f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        shell.Controls.Add(autoTitle);

        var autoCheck = new CheckBox()
        {
            Text = autoApprove ? L("Enabled", "사용 중") : L("Disabled", "꺼짐"),
            Left = mainLeft + mainWidth - 150, Top = 460, Width = 130, Height = 22,
            Font = UiFont(9.8f),
            ForeColor = FgWhite, BackColor = Color.Transparent,
            Checked = autoApprove
        };
        autoCheck.CheckedChanged += (s, ev) => {
            autoCheck.Text = autoCheck.Checked ? L("Enabled", "사용 중") : L("Disabled", "꺼짐");
            RunRegistryAction("set-auto-approve", "--channel-id", selectedChannelId, "--value", autoCheck.Checked ? "1" : "0");
        };
        shell.Controls.Add(autoCheck);

        var autoDivider = new Label() { Left = mainLeft, Top = 500, Width = mainWidth - 20, Height = 1, BackColor = SepColor };
        shell.Controls.Add(autoDivider);

        int actionTop = 552;
        if (warnings.Length > 0)
        {
            var warningLabel = new Label()
            {
                Text = L("Needs attention", "확인 필요") + ": " + Convert.ToString(warnings[0]),
                Left = mainLeft, Top = 520, Width = mainWidth - 40, Height = 22,
                Font = UiFont(10.2f),
                ForeColor = Color.FromArgb(255, 186, 73), BackColor = Color.Transparent
            };
            shell.Controls.Add(warningLabel);
            actionTop = 560;
        }

        var saveBtn = MakeDarkButton(L("Save Changes", "변경 저장"), mainLeft, actionTop, 154, 38, AccentBlue, Color.White);
        saveBtn.Click += (s, ev) => {
            string nextProjectPath = folderBox.Text.Trim();
            if (string.IsNullOrWhiteSpace(nextProjectPath) || !Directory.Exists(nextProjectPath))
            {
                MessageBox.Show(
                    L("Project Folder does not exist:\n", "프로젝트 폴더가 없습니다:\n") + nextProjectPath,
                    L("Channel Workspace", "채널 작업공간"),
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }

            var selectedChoice = agentCombo.SelectedItem as ModeChoice;
            string selectedMode = selectedChoice == null ? "" : selectedChoice.Value;
            bool success = RunRegistryAction(
                "connect-workspace",
                "--channel-id", selectedChannelId,
                "--guild-id", guildId,
                "--project-path", nextProjectPath,
                "--agent-type", string.IsNullOrWhiteSpace(selectedMode) ? "generic" : selectedMode,
                "--fresh-session", "false"
            );
            if (success)
            {
                selectedRegistryChannelId = selectedChannelId;
                RebuildControlPanel();
            }
        };
        shell.Controls.Add(saveBtn);

        var resetBtn = MakeDarkButton(ResetNextSessionLabel(), mainLeft + 170, actionTop, 160, 38, Color.FromArgb(52, 56, 63), FgWhite);
        resetBtn.Click += (s, ev) => {
            var confirm = MessageBox.Show(
                BuildResetNextSessionPrompt(false),
                ResetNextSessionLabel(),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question
            );
            if (confirm == DialogResult.Yes && RunRegistryAction("clear-session", "--channel-id", selectedChannelId))
                RebuildControlPanel();
        };
        shell.Controls.Add(resetBtn);

        var removeBtn = MakeDarkButton(RemoveChannelLabel(), mainLeft + 346, actionTop, 136, 38, Color.FromArgb(86, 45, 45), Color.FromArgb(255, 190, 190));
        removeBtn.Click += (s, ev) => {
            var confirm = MessageBox.Show(
                BuildRemoveChannelPrompt(),
                RemoveChannelLabel(),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Warning
            );
            if (confirm == DialogResult.Yes && RunRegistryAction("remove-registration", "--channel-id", selectedChannelId))
            {
                selectedRegistryChannelId = "";
                RebuildControlPanel();
            }
        };
        shell.Controls.Add(removeBtn);

        controlPanel.Controls.Add(shell);
        return y + shellHeight + 10;
    }

    private int AddCompactChannelListPanel(int y, int btnWidth)
    {
        if (registrySnapshot == null)
        {
            bool hasRegistryError = !string.IsNullOrWhiteSpace(registryError);
            int panelHeight = hasRegistryError ? 148 : 118;
            var statePanel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = panelHeight, BackColor = BgPanel };
            using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, panelHeight), 8))
                statePanel.Region = new Region(path);

            var title = new Label()
            {
                Text = hasRegistryError ? L("Could not load connections", "연결 목록을 불러오지 못했습니다") : L("Loading connections", "연결 목록 불러오는 중"),
                Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
                Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                ForeColor = hasRegistryError ? Color.FromArgb(255, 186, 73) : FgWhite,
                BackColor = Color.Transparent
            };
            statePanel.Controls.Add(title);

            var body = new Label()
            {
                Text = hasRegistryError
                    ? registryError
                    : L("Reading the saved channel, folder, and agent connections.", "저장된 채널, 폴더, 에이전트 연결을 읽고 있습니다."),
                Left = 14, Top = 36, Width = btnWidth - 28, Height = 42,
                Font = new Font(FontFamily.GenericSansSerif, 8.5f),
                ForeColor = FgGray, BackColor = Color.Transparent
            };
            statePanel.Controls.Add(body);

            var retryBtn = MakeDarkButton(L("Reload", "새로고침"), 14, panelHeight - 44, 116, 30, BgButton, FgWhite);
            retryBtn.Click += (s, ev) => { RefreshRegistrySnapshotAsync(true); };
            statePanel.Controls.Add(retryBtn);

            controlPanel.Controls.Add(statePanel);
            return y + panelHeight + 10;
        }

        var summary = ToDictionary(registrySnapshot.ContainsKey("summary") ? registrySnapshot["summary"] : null);
        var registrations = ToObjectArray(registrySnapshot.ContainsKey("registrations") ? registrySnapshot["registrations"] : null);
        int warningCount = 0;
        int.TryParse(ReadString(summary, "warningCount"), out warningCount);

        var summaryPanel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = 94, BackColor = BgPanel };
        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, 94), 8))
            summaryPanel.Region = new Region(path);

        var summaryTitle = new Label()
        {
            Text = L("Connected Channels", "연결된 채널"),
            Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
            Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        summaryPanel.Controls.Add(summaryTitle);

        var summaryBody = new Label()
        {
            Text = L("Channel, folder, and agent are managed together here.", "채널, 폴더, 에이전트를 여기에서 함께 관리합니다."),
            Left = 14, Top = 34, Width = btnWidth - 28, Height = 18,
            Font = new Font(FontFamily.GenericSansSerif, 8.3f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        summaryPanel.Controls.Add(summaryBody);

        var summaryMeta = new Label()
        {
            Text = registrations.Length + L(" channel(s) connected", "개 연결됨") + "  |  " + warningCount + L(" need attention", "개 확인 필요"),
            Left = 14, Top = 56, Width = btnWidth - 28, Height = 16,
            Font = new Font(FontFamily.GenericSansSerif, 8f),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        };
        summaryPanel.Controls.Add(summaryMeta);

        controlPanel.Controls.Add(summaryPanel);
        y += 104;

        if (registrations.Length == 0)
        {
            var emptyPanel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = 110, BackColor = BgPanel };
            using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, 110), 8))
                emptyPanel.Region = new Region(path);

            var emptyTitle = new Label()
            {
                Text = L("No channels connected yet", "아직 연결된 채널이 없습니다"),
                Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
                Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                ForeColor = FgWhite, BackColor = Color.Transparent
            };
            emptyPanel.Controls.Add(emptyTitle);

            var emptyBody = new Label()
            {
                Text = L("Open the Connect tab, enter a channel, then save its folder and agent.", "연결 탭에서 채널을 입력하고 폴더와 에이전트를 저장하세요."),
                Left = 14, Top = 36, Width = btnWidth - 28, Height = 34,
                Font = new Font(FontFamily.GenericSansSerif, 8.4f),
                ForeColor = FgGray, BackColor = Color.Transparent
            };
            emptyPanel.Controls.Add(emptyBody);

            controlPanel.Controls.Add(emptyPanel);
            return y + 120;
        }

        foreach (object registrationObj in registrations)
        {
            var registration = ToDictionary(registrationObj);
            if (registration == null) continue;

            string channelId = ReadString(registration, "channelId");
            string guildId = ReadString(registration, "guildId");
            string projectPath = ReadString(registration, "projectPath");
            string selectedAgentType = ReadString(registration, "selectedAgentType");
            string sessionId = ReadString(registration, "sessionId");
            string sessionStatus = ReadString(registration, "sessionStatus");
            string lastActivity = ReadString(registration, "lastActivity");
            bool autoApprove = ReadBool(registration, "autoApprove");
            var warnings = ToObjectArray(registration.ContainsKey("warnings") ? registration["warnings"] : null);

            int cardHeight = warnings.Length > 0 ? 244 : 212;
            var card = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = cardHeight, BackColor = BgPanel };
            using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, cardHeight), 8))
                card.Region = new Region(path);

            var cardTitle = new Label()
            {
                Text = BuildChannelCardTitle(channelId),
                Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
                Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                ForeColor = FgWhite, BackColor = Color.Transparent
            };
            card.Controls.Add(cardTitle);

            var serverLabel = new Label()
            {
                Text = L("Server", "서버") + ": " + (string.IsNullOrWhiteSpace(guildId) ? "-" : guildId),
                Left = 14, Top = 34, Width = btnWidth - 28, Height = 16,
                Font = new Font(FontFamily.GenericSansSerif, 8.1f),
                ForeColor = FgDimGray, BackColor = Color.Transparent
            };
            card.Controls.Add(serverLabel);

            var folderTitle = new Label()
            {
                Text = L("Project Folder", "프로젝트 폴더"),
                Left = 14, Top = 58, Width = 120, Height = 16,
                Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
                ForeColor = FgWhite, BackColor = Color.Transparent
            };
            card.Controls.Add(folderTitle);

            var folderValue = new Label()
            {
                Text = CompactProjectPath(projectPath),
                Left = 14, Top = 76, Width = btnWidth - 28, Height = 32,
                Font = new Font(FontFamily.GenericSansSerif, 8.2f),
                ForeColor = FgGray, BackColor = Color.Transparent,
                AutoEllipsis = true
            };
            card.Controls.Add(folderValue);

            var agentTitle = new Label()
            {
                Text = L("Assigned Mode", "에이전트"),
                Left = 14, Top = 112, Width = 110, Height = 16,
                Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
                ForeColor = FgWhite, BackColor = Color.Transparent
            };
            card.Controls.Add(agentTitle);

            var agentCombo = new ComboBox()
            {
                Left = 14, Top = 132, Width = 180, Height = 24,
                DropDownStyle = ComboBoxStyle.DropDownList,
                BackColor = Color.FromArgb(45, 45, 45),
                ForeColor = Color.White,
            };
            foreach (var choice in BuildModeChoices())
                agentCombo.Items.Add(choice);
            SelectModeChoice(agentCombo, selectedAgentType);
            card.Controls.Add(agentCombo);

            var saveAgentBtn = MakeDarkButton(L("Apply Mode", "모드 적용"), 204, 130, 108, 28, AccentBlue, Color.White);
            saveAgentBtn.Click += (s, ev) => {
                var selectedChoice = agentCombo.SelectedItem as ModeChoice;
                string selectedMode = selectedChoice == null ? "" : selectedChoice.Value;
                bool success = string.IsNullOrWhiteSpace(selectedMode)
                    ? RunRegistryAction("clear-agent", "--channel-id", channelId)
                    : RunRegistryAction("set-agent", "--channel-id", channelId, "--agent-type", selectedMode);
                if (success)
                    RebuildControlPanel();
            };
            card.Controls.Add(saveAgentBtn);

            var sessionLabel = new Label()
            {
                Text = BuildStoredSessionSummary(sessionId, sessionStatus, lastActivity),
                Left = 14, Top = 164, Width = btnWidth - 28, Height = 28,
                Font = new Font(FontFamily.GenericSansSerif, 7.9f),
                ForeColor = FgDimGray, BackColor = Color.Transparent
            };
            card.Controls.Add(sessionLabel);

            int buttonTop = 194;
            if (warnings.Length > 0)
            {
                var warningLabel = new Label()
                {
                    Text = L("Needs attention", "확인 필요") + ": " + Convert.ToString(warnings[0]),
                    Left = 14, Top = 194, Width = btnWidth - 28, Height = 34,
                    Font = new Font(FontFamily.GenericSansSerif, 8f),
                    ForeColor = Color.FromArgb(255, 186, 73), BackColor = Color.Transparent
                };
                card.Controls.Add(warningLabel);
                buttonTop = 226;
            }

            var openBtn = MakeDarkButton(L("Open Folder", "폴더 열기"), 14, buttonTop, 104, 30, BgButton, FgWhite);
            openBtn.Click += (s, ev) => { try { Process.Start("explorer.exe", QuoteArg(projectPath)); } catch { } };
            card.Controls.Add(openBtn);

            var resetBtn = MakeDarkButton(ResetNextSessionLabel(), 126, buttonTop, 122, 30, BtnRestart, Color.FromArgb(220, 180, 90));
            resetBtn.Click += (s, ev) => {
                var confirm = MessageBox.Show(
                    BuildResetNextSessionPrompt(false),
                    ResetNextSessionLabel(),
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Question
                );
                if (confirm == DialogResult.Yes && RunRegistryAction("clear-session", "--channel-id", channelId))
                    RebuildControlPanel();
            };
            card.Controls.Add(resetBtn);

            var removeBtn = MakeDarkButton(RemoveChannelLabel(), 256, buttonTop, 96, 30, BtnStop, Color.FromArgb(230, 120, 120));
            removeBtn.Click += (s, ev) => {
                var confirm = MessageBox.Show(
                    BuildRemoveChannelPrompt(),
                    RemoveChannelLabel(),
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning
                );
                if (confirm == DialogResult.Yes && RunRegistryAction("remove-registration", "--channel-id", channelId))
                    RebuildControlPanel();
            };
            card.Controls.Add(removeBtn);

            var autoCheck = new CheckBox()
            {
                Text = L("Auto-approve", "자동 승인"),
                Left = 362, Top = buttonTop + 6, Width = 100, Height = 20,
                Font = new Font(FontFamily.GenericSansSerif, 8.2f),
                ForeColor = FgWhite, BackColor = Color.Transparent,
                Checked = autoApprove
            };
            autoCheck.CheckedChanged += (s, ev) => {
                RunRegistryAction("set-auto-approve", "--channel-id", channelId, "--value", autoCheck.Checked ? "1" : "0");
            };
            card.Controls.Add(autoCheck);

            controlPanel.Controls.Add(card);
            y += cardHeight + 10;
        }

        return y;
    }

    private string BuildRuntimeContractSummary(string readinessLevel, string runtimeRoot)
    {
        if (!string.IsNullOrWhiteSpace(runtimeRoot))
            return "Runtime contract root: " + runtimeRoot;
        if (readinessLevel == "guided")
            return "Runtime contract: optional. A README or stable run/test/build commands are enough here.";
        if (readinessLevel == "native-control-plane")
            return "Runtime contract: expected, but the exact root was not detected in this snapshot.";
        return "Runtime contract: not required. Generic repos work immediately without custom setup.";
    }

    private string BuildWorkspaceUseCases(string readinessLevel)
    {
        if (readinessLevel == "guided")
            return "Best for right now: read the README, run stable scripts, inspect logs/results, and make normal code changes without changing the channel mode.";
        if (readinessLevel == "native-control-plane")
            return "Best for right now: runtime status checks, safe wrapper commands, logs, and result folders through the project-native workflow.";
        return "Best for right now: repo tours, edits, tests/builds, or first-file bootstrap work. Generic mode is still the normal default here.";
    }

    private string BuildDiscordTargetSummary(string readinessLevel, string entrypointHint, string selectedAgentType, string recommendedActionType)
    {
        if (!string.IsNullOrWhiteSpace(entrypointHint))
            return "Discord target: " + entrypointHint;
        if (recommendedActionType == "clear-agent")
            return "Discord target: clear the specialized mode so this channel goes back to the standard Codex workspace flow.";
        if (!string.IsNullOrWhiteSpace(selectedAgentType))
            return "Discord target: the selected specialized runtime for this workspace.";
        if (readinessLevel == "guided")
            return "Discord target: the standard Codex workspace flow, using any local README or obvious scripts as guidance.";
        return "Discord target: the standard Codex workspace flow for reading files, editing code, and running ordinary commands.";
    }

    private string FormatRegistryTimestamp(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return "No activity yet";

        DateTime parsed;
        if (DateTime.TryParse(raw, out parsed))
            return parsed.ToLocalTime().ToString("yyyy-MM-dd HH:mm");

        return raw;
    }

    private string BuildStoredSessionSummary(string sessionId, string status, string lastActivity)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
            return "Stored Codex thread: none yet. The next Discord message will start fresh.";

        string normalizedStatus = (status ?? "").Trim().ToLowerInvariant();
        string sessionState;
        if (normalizedStatus == "waiting")
            sessionState = "waiting for approval or input";
        else if (normalizedStatus == "online")
            sessionState = "active";
        else if (normalizedStatus == "offline")
            sessionState = "stopped unexpectedly";
        else if (normalizedStatus == "idle")
            sessionState = "ready to resume";
        else
            sessionState = string.IsNullOrWhiteSpace(status) ? "stored" : status;

        return "Stored Codex thread: " + sessionState + " | Last activity: " + FormatRegistryTimestamp(lastActivity);
    }

    private string BuildStoredSessionHelp(string sessionId, string status, string recommendedActionType)
    {
        bool hasActiveTurn = IsSessionCurrentlyActive(status);
        if (!string.IsNullOrWhiteSpace(recommendedActionType))
        {
            if (string.IsNullOrWhiteSpace(sessionId))
                return "Tray mode changes already reset the stored Codex thread. The next Discord message will start clean in the newly selected mode.";

            return hasActiveTurn
                ? "Changing Assigned mode clears only the stored Codex thread for the next Discord turn. It does not stop the task that is already running."
                : "Changing Assigned mode clears the stored Codex thread automatically. Use Reset Next Session only when you want to discard context without changing the channel mode.";
        }

        if (string.IsNullOrWhiteSpace(sessionId))
            return "No stored Codex thread exists yet. The first Discord message will create one automatically.";

        return hasActiveTurn
            ? "Reset Next Session clears only the stored Codex thread for the next Discord message. It does not stop the task that is already running."
            : "Click Reset Next Session only if Discord keeps resuming stale context or if you want the next task to start clean.";
    }

    private Dictionary<string, object> LoadRegistrySnapshotFromCli()
    {
        try
        {
            string cliPath = Path.Combine(botDir, "dist", "desktop", "registry-cli.js");
            if (!File.Exists(cliPath))
            {
                registryError = "Registry CLI is not built yet.";
                return null;
            }

            string output = RunCmdOutput(ResolveNodeCommand(), QuoteArg(cliPath) + " snapshot");
            if (string.IsNullOrWhiteSpace(output))
            {
                registryError = "Registry CLI returned no output.";
                return null;
            }

            string[] lines = output.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            if (lines.Length == 0)
            {
                registryError = "Registry CLI returned no JSON payload.";
                return null;
            }

            var serializer = new JavaScriptSerializer();
            serializer.MaxJsonLength = int.MaxValue;
            var payload = serializer.DeserializeObject(lines[lines.Length - 1]) as Dictionary<string, object>;
            if (payload == null)
            {
                registryError = "Registry CLI returned an unreadable payload.";
                return null;
            }

            if (payload.ContainsKey("error"))
                registryError = Convert.ToString(payload["error"]);
            else
                registryError = "";

            return payload.ContainsKey("snapshot") ? payload["snapshot"] as Dictionary<string, object> : null;
        }
        catch (Exception ex)
        {
            registryError = ex.Message;
            return null;
        }
    }

    private void RefreshRegistrySnapshotAsync(bool rebuildWhenFinished)
    {
        ThreadPool.QueueUserWorkItem(_ =>
        {
            registrySnapshot = LoadRegistrySnapshotFromCli();
            registryLastFetched = DateTime.Now;
            if (rebuildWhenFinished && controlPanel != null && !controlPanel.IsDisposed)
            {
                try
                {
                    controlPanel.BeginInvoke((MethodInvoker)delegate
                    {
                        RebuildControlPanel();
                    });
                }
                catch { }
            }
        });
    }

    private bool RunRegistryAction(string command, params string[] args)
    {
        var payload = RunRegistryPayloadCommand(command, true, true, args);
        return payload != null && payload.ContainsKey("ok") && ReadBool(payload, "ok");
    }

    private Dictionary<string, object> RunRegistryPayloadCommand(string command, bool refreshRegistrySnapshot, bool showErrors, params string[] args)
    {
        try
        {
            string cliPath = Path.Combine(botDir, "dist", "desktop", "registry-cli.js");
            if (!File.Exists(cliPath))
            {
                if (showErrors)
                {
                    MessageBox.Show(
                        "The desktop registry CLI is missing. Please rebuild the project first.",
                        "Registry Action Failed",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Warning
                    );
                }
                return null;
            }

            string arguments = QuoteArg(cliPath) + " " + command;
            for (int i = 0; i < args.Length; i++)
                arguments += " " + QuoteArg(args[i]);

            string output = RunCmdOutput(ResolveNodeCommand(), arguments);
            if (string.IsNullOrWhiteSpace(output)) return null;

            string[] lines = output.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
            if (lines.Length == 0) return null;

            var serializer = new JavaScriptSerializer();
            serializer.MaxJsonLength = int.MaxValue;
            var payload = serializer.DeserializeObject(lines[lines.Length - 1]) as Dictionary<string, object>;
            if (payload == null) return null;

            if (payload.ContainsKey("ok") && ReadBool(payload, "ok"))
            {
                if (refreshRegistrySnapshot)
                    RefreshRegistrySnapshotAsync(true);
                return payload;
            }

            string error = payload.ContainsKey("error") ? Convert.ToString(payload["error"]) : "Unknown registry action failure.";
            if (showErrors)
                MessageBox.Show(error, "Registry Action Failed", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return null;
        }
        catch (Exception ex)
        {
            if (showErrors)
                MessageBox.Show(ex.Message, "Registry Action Failed", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return null;
        }
    }

    private Dictionary<string, object> LoadProjectCommandsPayload(string channelId)
    {
        if (string.IsNullOrWhiteSpace(channelId))
            return null;

        return RunRegistryPayloadCommand("commands-read", false, false, "--channel-id", channelId);
    }

    private string SerializeCommandFieldsForEditor(object[] rawFields)
    {
        var lines = new List<string>();
        foreach (object fieldObj in rawFields)
        {
            var field = ToDictionary(fieldObj);
            if (field == null)
                continue;

            string name = ReadString(field, "name");
            if (string.IsNullOrWhiteSpace(name))
                continue;

            string type = ReadString(field, "type");
            bool required = ReadBool(field, "required");
            string description = ReadString(field, "description");
            var options = new List<string>();
            if (field.ContainsKey("options"))
            {
                foreach (object optionObj in ToObjectArray(field["options"]))
                {
                    string option = Convert.ToString(optionObj);
                    if (!string.IsNullOrWhiteSpace(option))
                        options.Add(option.Trim());
                }
            }

            lines.Add(name + " | " + type + " | " + (required ? "required" : "optional") + " | " + string.Join(",", options.ToArray()) + " | " + description);
        }

        return string.Join(Environment.NewLine, lines.ToArray());
    }

    private object[] ParseCommandFieldsEditorText(string text, out string error)
    {
        error = "";
        var fields = new List<Dictionary<string, object>>();
        string[] lines = (text ?? "").Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries);
        for (int i = 0; i < lines.Length; i++)
        {
            string line = (lines[i] ?? "").Trim();
            if (string.IsNullOrWhiteSpace(line))
                continue;

            string[] parts = line.Split(new[] { '|' }, 5, StringSplitOptions.None);
            string name = parts.Length > 0 ? parts[0].Trim() : "";
            string type = parts.Length > 1 ? parts[1].Trim().ToLowerInvariant() : "";
            string requiredToken = parts.Length > 2 ? parts[2].Trim().ToLowerInvariant() : "";
            string optionsToken = parts.Length > 3 ? parts[3].Trim() : "";
            string description = parts.Length > 4 ? parts[4].Trim() : "";

            if (string.IsNullOrWhiteSpace(name))
            {
                error = "Every command field needs a name.";
                return new object[0];
            }

            if (type != "string" && type != "number" && type != "boolean" && type != "choice")
            {
                error = "Supported field types are string, number, boolean, and choice.";
                return new object[0];
            }

            bool required = requiredToken == "required" || requiredToken == "true" || requiredToken == "yes" || requiredToken == "1";
            var field = new Dictionary<string, object>();
            field["name"] = name;
            field["type"] = type;
            field["required"] = required;
            if (!string.IsNullOrWhiteSpace(description))
                field["description"] = description;

            if (type == "choice")
            {
                if (string.IsNullOrWhiteSpace(optionsToken))
                {
                    error = "Choice fields need comma-separated options.";
                    return new object[0];
                }

                var options = new List<string>();
                foreach (string optionPart in optionsToken.Split(new[] { ',' }, StringSplitOptions.RemoveEmptyEntries))
                {
                    string normalized = optionPart.Trim();
                    if (!string.IsNullOrWhiteSpace(normalized))
                        options.Add(normalized);
                }

                if (options.Count == 0)
                {
                    error = "Choice fields need at least one option.";
                    return new object[0];
                }

                field["options"] = options.ToArray();
            }

            fields.Add(field);
        }

        return fields.ToArray();
    }

    private bool OpenProjectCommandEditorDialog(RegistrationChoice registration, Dictionary<string, object> command, bool forceCreateMode = false)
    {
        if (registration == null || string.IsNullOrWhiteSpace(registration.ChannelId))
            return false;

        bool saved = false;
        bool editing = command != null && !forceCreateMode;
        bool fromTemplate = command != null && forceCreateMode;
        string initialId = command == null ? "" : ReadString(command, "id");
        string initialLabel = command == null ? "" : ReadString(command, "label");
        string initialDescription = command == null ? "" : ReadString(command, "description");
        string initialFields = command == null
            ? ""
            : SerializeCommandFieldsForEditor(ToObjectArray(command.ContainsKey("fields") ? command["fields"] : null));

        using (var form = new Form())
        {
            form.Text = editing ? L("Edit Command", "명령 편집") : L("Add Command", "명령 추가");
            form.StartPosition = FormStartPosition.CenterParent;
            form.FormBorderStyle = FormBorderStyle.FixedDialog;
            form.MaximizeBox = false;
            form.MinimizeBox = false;
            form.ClientSize = new Size(580, 560);
            form.BackColor = BgPanel;
            form.ForeColor = FgWhite;

            form.Controls.Add(new Label()
            {
                Text = L("Command ID", "명령 ID"),
                Left = 18,
                Top = 18,
                Width = 120,
                Height = 16,
                Font = UiFont(8.6f, FontStyle.Bold),
                ForeColor = FgDimGray,
                BackColor = Color.Transparent
            });

            var idBox = new TextBox()
            {
                Left = 18,
                Top = 38,
                Width = 250,
                Height = 30,
                BackColor = BgDark,
                ForeColor = Color.White,
                BorderStyle = BorderStyle.FixedSingle,
                Font = DataFont(9.4f),
                Text = initialId
            };
            idBox.HandleCreated += (s, e) => {
                SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "watch.add");
            };
            form.Controls.Add(idBox);

            form.Controls.Add(new Label()
            {
                Text = L("Command Name", "명령 이름"),
                Left = 292,
                Top = 18,
                Width = 120,
                Height = 16,
                Font = UiFont(8.6f, FontStyle.Bold),
                ForeColor = FgDimGray,
                BackColor = Color.Transparent
            });

            var labelBox = new TextBox()
            {
                Left = 292,
                Top = 38,
                Width = 270,
                Height = 30,
                BackColor = BgDark,
                ForeColor = Color.White,
                BorderStyle = BorderStyle.FixedSingle,
                Font = UiFont(9.2f),
                Text = initialLabel
            };
            labelBox.HandleCreated += (s, e) => {
                SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, L("Watch Add", "Watch Add"));
            };
            form.Controls.Add(labelBox);

            form.Controls.Add(new Label()
            {
                Text = L("Description", "설명"),
                Left = 18,
                Top = 82,
                Width = 120,
                Height = 16,
                Font = UiFont(8.6f, FontStyle.Bold),
                ForeColor = FgDimGray,
                BackColor = Color.Transparent
            });

            var descriptionBox = new TextBox()
            {
                Left = 18,
                Top = 102,
                Width = 544,
                Height = 56,
                BackColor = BgDark,
                ForeColor = Color.White,
                BorderStyle = BorderStyle.FixedSingle,
                Font = UiFont(8.8f),
                Multiline = true,
                Text = initialDescription
            };
            descriptionBox.HandleCreated += (s, e) => {
                SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, L("What this command should do when the runtime receives it", "런타임이 이 명령을 받았을 때 무엇을 해야 하는지 적어주세요"));
            };
            form.Controls.Add(descriptionBox);

            form.Controls.Add(new Label()
            {
                Text = L("Fields", "입력 필드"),
                Left = 18,
                Top = 172,
                Width = 120,
                Height = 16,
                Font = UiFont(8.6f, FontStyle.Bold),
                ForeColor = FgDimGray,
                BackColor = Color.Transparent
            });

            form.Controls.Add(new Label()
            {
                Text = L(
                    "One field per line: name | type | required | options | description",
                    "한 줄에 하나씩: 이름 | 타입 | 필수여부 | 옵션 | 설명"
                ),
                Left = 18,
                Top = 194,
                Width = 544,
                Height = 18,
                Font = UiFont(8.2f),
                ForeColor = FgGray,
                BackColor = Color.Transparent
            });

            form.Controls.Add(new Label()
            {
                Text = L(
                    "Examples: price | number | required | | Max KRW, category | choice | required | gpu,cpu | Market category",
                    "예시: price | number | required | | 최대 금액, category | choice | required | gpu,cpu | 카테고리"
                ),
                Left = 18,
                Top = 214,
                Width = 544,
                Height = 18,
                Font = UiFont(8.0f),
                ForeColor = FgDimGray,
                BackColor = Color.Transparent
            });

            var fieldsBox = new TextBox()
            {
                Left = 18,
                Top = 238,
                Width = 544,
                Height = 180,
                BackColor = BgDark,
                ForeColor = Color.White,
                BorderStyle = BorderStyle.FixedSingle,
                Font = DataFont(8.7f),
                Multiline = true,
                ScrollBars = ScrollBars.Vertical,
                Text = initialFields
            };
            fieldsBox.HandleCreated += (s, e) => {
                SendMessage(((TextBox)s).Handle, EM_SETCUEBANNER, IntPtr.Zero, "query | string | required | | Search text");
            };
            form.Controls.Add(fieldsBox);

            form.Controls.Add(new Label()
            {
                Text = L("Start with a dotted id like `watch.add`.", "ID는 `watch.add` 같은 점 표기 형태로 시작하면 좋습니다."),
                Left = 18,
                Top = 430,
                Width = 544,
                Height = 16,
                Font = UiFont(8.0f),
                ForeColor = FgGray,
                BackColor = Color.Transparent
            });

            form.Controls.Add(new Label()
            {
                Text = L("Leave Fields empty when the command should run without inputs.", "입력값이 필요 없는 명령이면 Fields를 비워두면 됩니다."),
                Left = 18,
                Top = 448,
                Width = 544,
                Height = 16,
                Font = UiFont(8.0f),
                ForeColor = FgGray,
                BackColor = Color.Transparent
            });

            form.Controls.Add(new Label()
            {
                Text = L("Field types: string, number, boolean, choice.", "필드 타입은 string, number, boolean, choice를 지원합니다."),
                Left = 18,
                Top = 466,
                Width = 544,
                Height = 16,
                Font = UiFont(8.0f),
                ForeColor = FgGray,
                BackColor = Color.Transparent
            });

            var saveBtn = MakeDarkButton(editing ? L("Save Command", "명령 저장") : L("Add Command", "명령 추가"), 338, 442, 120, 34, AccentBlue, Color.White);
            saveBtn.Top = 510;
            saveBtn.Click += (s, e) => {
                string commandId = idBox.Text.Trim();
                string commandLabel = labelBox.Text.Trim();
                string description = descriptionBox.Text.Trim();
                if (string.IsNullOrWhiteSpace(commandId) || string.IsNullOrWhiteSpace(commandLabel))
                {
                    MessageBox.Show(L("Command ID and name are required.", "명령 ID와 이름은 필수입니다."), form.Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }

                string parseError;
                object[] fields = ParseCommandFieldsEditorText(fieldsBox.Text, out parseError);
                if (!string.IsNullOrWhiteSpace(parseError))
                {
                    MessageBox.Show(parseError, form.Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                    return;
                }

                var serializer = new JavaScriptSerializer();
                serializer.MaxJsonLength = int.MaxValue;
                if (RunRegistryAction(
                    "commands-upsert",
                    "--channel-id", registration.ChannelId,
                    "--id", commandId,
                    "--label", commandLabel,
                    "--description", description,
                    "--fields-json", serializer.Serialize(fields)
                ))
                {
                    saved = true;
                    form.Close();
                }
            };
            form.Controls.Add(saveBtn);

            var cancelBtn = MakeDarkButton(L("Cancel", "취소"), 466, 442, 96, 34, BgButton, FgWhite);
            cancelBtn.Top = 510;
            cancelBtn.Click += (s, e) => form.Close();
            form.Controls.Add(cancelBtn);

            form.ShowDialog();
        }

        return saved;
    }

    private bool OpenProjectCommandRunDialog(RegistrationChoice registration, Dictionary<string, object> command)
    {
        if (registration == null || string.IsNullOrWhiteSpace(registration.ChannelId) || command == null)
            return false;

        string commandId = ReadString(command, "id");
        string commandLabel = ReadString(command, "label");
        var fields = ToObjectArray(command.ContainsKey("fields") ? command["fields"] : null);
        if (fields.Length == 0)
        {
            var confirm = MessageBox.Show(
                L("Queue this command now?\n\nThe result will appear back in Discord.", "이 명령을 지금 큐에 넣을까요?\n\n결과는 다시 Discord로 돌아옵니다."),
                string.IsNullOrWhiteSpace(commandLabel) ? commandId : commandLabel,
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question
            );
            if (confirm != DialogResult.Yes)
                return false;

            var serializer = new JavaScriptSerializer();
            return RunRegistryAction(
                "commands-run",
                "--channel-id", registration.ChannelId,
                "--id", commandId,
                "--args-json", serializer.Serialize(new Dictionary<string, object>())
            );
        }

        bool queued = false;
        using (var form = new Form())
        {
            form.Text = string.IsNullOrWhiteSpace(commandLabel) ? commandId : commandLabel;
            form.StartPosition = FormStartPosition.CenterParent;
            form.FormBorderStyle = FormBorderStyle.FixedDialog;
            form.MaximizeBox = false;
            form.MinimizeBox = false;
            int formHeight = 180 + (fields.Length * 68);
            form.ClientSize = new Size(520, Math.Max(300, formHeight));
            form.BackColor = BgPanel;
            form.ForeColor = FgWhite;

            form.Controls.Add(new Label()
            {
                Text = string.IsNullOrWhiteSpace(commandLabel) ? commandId : commandLabel,
                Left = 18,
                Top = 16,
                Width = 484,
                Height = 20,
                Font = UiFont(12f, FontStyle.Bold),
                ForeColor = FgWhite,
                BackColor = Color.Transparent
            });

            form.Controls.Add(new Label()
            {
                Text = L("Fill the inputs below. The controller will validate them and send a fixed command payload to the project runtime.", "아래 입력값을 채우세요. 컨트롤러가 검증한 뒤 고정 명령 payload로 프로젝트 런타임에 전달합니다."),
                Left = 18,
                Top = 40,
                Width = 484,
                Height = 34,
                Font = UiFont(8.2f),
                ForeColor = FgGray,
                BackColor = Color.Transparent
            });

            var fieldControls = new List<Control>();
            var fieldMetadata = new List<Dictionary<string, object>>();
            int top = 82;
            foreach (object fieldObj in fields)
            {
                var field = ToDictionary(fieldObj);
                if (field == null)
                    continue;

                string fieldName = ReadString(field, "name");
                string fieldLabel = ReadString(field, "label");
                if (string.IsNullOrWhiteSpace(fieldLabel))
                    fieldLabel = fieldName;
                string fieldType = ReadString(field, "type");
                bool required = ReadBool(field, "required");
                string fieldDescription = ReadString(field, "description");

                form.Controls.Add(new Label()
                {
                    Text = fieldLabel + (required ? " *" : ""),
                    Left = 18,
                    Top = top,
                    Width = 220,
                    Height = 16,
                    Font = UiFont(8.6f, FontStyle.Bold),
                    ForeColor = FgDimGray,
                    BackColor = Color.Transparent
                });

                Control inputControl;
                if (fieldType == "choice")
                {
                    var combo = new ComboBox()
                    {
                        Left = 18,
                        Top = top + 20,
                        Width = 220,
                        Height = 28,
                        DropDownStyle = ComboBoxStyle.DropDownList,
                        BackColor = BgDark,
                        ForeColor = Color.White,
                        Font = UiFont(9.0f)
                    };
                    foreach (object optionObj in ToObjectArray(field.ContainsKey("options") ? field["options"] : null))
                    {
                        string option = Convert.ToString(optionObj);
                        if (!string.IsNullOrWhiteSpace(option))
                            combo.Items.Add(option.Trim());
                    }
                    if (combo.Items.Count > 0)
                        combo.SelectedIndex = 0;
                    inputControl = combo;
                }
                else if (fieldType == "boolean")
                {
                    var check = new CheckBox()
                    {
                        Left = 18,
                        Top = top + 22,
                        Width = 220,
                        Height = 20,
                        Text = L("Enabled", "사용"),
                        ForeColor = Color.White,
                        BackColor = Color.Transparent,
                        Font = UiFont(8.8f)
                    };
                    inputControl = check;
                }
                else
                {
                    var box = new TextBox()
                    {
                        Left = 18,
                        Top = top + 20,
                        Width = 220,
                        Height = 28,
                        BackColor = BgDark,
                        ForeColor = Color.White,
                        BorderStyle = BorderStyle.FixedSingle,
                        Font = fieldType == "number" ? DataFont(9.0f) : UiFont(9.0f)
                    };
                    inputControl = box;
                }

                form.Controls.Add(inputControl);
                fieldControls.Add(inputControl);
                fieldMetadata.Add(field);

                if (!string.IsNullOrWhiteSpace(fieldDescription))
                {
                    form.Controls.Add(new Label()
                    {
                        Text = fieldDescription,
                        Left = 252,
                        Top = top + 22,
                        Width = 250,
                        Height = 28,
                        Font = UiFont(8.0f),
                        ForeColor = FgGray,
                        BackColor = Color.Transparent
                    });
                }

                top += 68;
            }

            var runBtn = MakeDarkButton(L("Run Command", "명령 실행"), 302, form.ClientSize.Height - 46, 120, 34, AccentBlue, Color.White);
            runBtn.Click += (s, e) => {
                var argsPayload = new Dictionary<string, object>();
                for (int i = 0; i < fieldControls.Count; i++)
                {
                    var field = fieldMetadata[i];
                    Control control = fieldControls[i];
                    string fieldName = ReadString(field, "name");
                    string fieldType = ReadString(field, "type");
                    bool required = ReadBool(field, "required");

                    if (fieldType == "boolean")
                    {
                        argsPayload[fieldName] = ((CheckBox)control).Checked;
                        continue;
                    }

                    string rawValue = control is ComboBox
                        ? Convert.ToString(((ComboBox)control).SelectedItem)
                        : ((TextBox)control).Text.Trim();

                    if (string.IsNullOrWhiteSpace(rawValue))
                    {
                        if (required)
                        {
                            MessageBox.Show(L("Fill every required field before running the command.", "필수 입력값을 모두 채운 뒤 실행하세요."), form.Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                            return;
                        }
                        continue;
                    }

                    if (fieldType == "number")
                    {
                        double parsedNumber;
                        if (!double.TryParse(rawValue, out parsedNumber))
                        {
                            MessageBox.Show(L("Number fields need a valid numeric value.", "숫자 필드는 올바른 숫자값이 필요합니다."), form.Text, MessageBoxButtons.OK, MessageBoxIcon.Warning);
                            return;
                        }
                        argsPayload[fieldName] = parsedNumber;
                    }
                    else
                    {
                        argsPayload[fieldName] = rawValue;
                    }
                }

                var serializer = new JavaScriptSerializer();
                serializer.MaxJsonLength = int.MaxValue;
                if (RunRegistryAction(
                    "commands-run",
                    "--channel-id", registration.ChannelId,
                    "--id", commandId,
                    "--args-json", serializer.Serialize(argsPayload)
                ))
                {
                    queued = true;
                    MessageBox.Show(L("Command queued. Watch Discord for the result.", "명령을 큐에 넣었습니다. 결과는 Discord에서 확인하세요."), form.Text, MessageBoxButtons.OK, MessageBoxIcon.Information);
                    form.Close();
                }
            };
            form.Controls.Add(runBtn);

            var cancelBtn = MakeDarkButton(L("Cancel", "취소"), 430, form.ClientSize.Height - 46, 72, 34, BgButton, FgWhite);
            cancelBtn.Click += (s, e) => form.Close();
            form.Controls.Add(cancelBtn);

            form.ShowDialog();
        }

        return queued;
    }

    private void FetchReleaseNotes()
    {
        try
        {
            string currentTag = ExtractTag(currentVersion);
            int[] currentParts = ParseVersion(currentTag);
            // Use PowerShell to call GitHub API and format release notes
            string psScript =
                "[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; " +
                "try { " +
                "$r = Invoke-RestMethod -Uri 'https://api.github.com/repos/chadingTV/codex-discord/releases' -TimeoutSec 10 -Headers @{'User-Agent'='codex-discord-tray'}; " +
                "$cv = '" + currentTag.Replace("'", "''") + "'.TrimStart('v').Split('.'); " +
                "$notes = @(); $latest = '" + currentTag.Replace("'", "''") + "'; " +
                "foreach($rel in $r) { " +
                "if($rel.draft) { continue }; " +
                "$rv = $rel.tag_name.TrimStart('v').Split('.'); " +
                "$newer = $false; " +
                "for($i=0; $i -lt [Math]::Max($rv.Length,$cv.Length); $i++) { " +
                "$a = if($i -lt $rv.Length){[int]$rv[$i]}else{0}; " +
                "$b = if($i -lt $cv.Length){[int]$cv[$i]}else{0}; " +
                "if($a -gt $b){$newer=$true;break}; if($a -lt $b){break} }; " +
                "if($newer) { " +
                "$body = $rel.body -replace '\\*\\*','' -replace '\\[([^\\]]+)\\]\\([^)]+\\)','$1'; " +
                "$body = ($body -split \\\"`n\\\" | Where-Object {$_ -notmatch 'Full Changelog:'}) -join \\\"`n\\\"; " +
                "$notes += \\\"--- $($rel.tag_name) ---`n$body\\\"; " +
                "$latest = $rel.tag_name } }; " +
                "Write-Output \\\"LATEST:$latest\\\"; " +
                "Write-Output 'NOTES:'; " +
                "$notes | ForEach-Object { Write-Output $_ } " +
                "} catch { Write-Output 'ERROR' }";
            string output = RunCmdOutput("powershell", "-NoProfile -ExecutionPolicy Bypass -Command \"" + psScript + "\"");
            string latestVersion = "";
            var noteLines = new System.Collections.Generic.List<string>();
            bool inNotes = false;
            foreach (var line in output.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries))
            {
                if (line.StartsWith("LATEST:")) latestVersion = line.Substring(7);
                else if (line == "NOTES:") inNotes = true;
                else if (inNotes) noteLines.Add(line);
            }
            string formattedNotes = string.Join("\r\n", noteLines.ToArray()).Trim();
            string fallbackVersion = RunCmdOutput("git", "-C \"" + botDir + "\" describe --tags --always origin/main").Trim();
            string fallbackNotes = BuildCommitPreview();

            cachedNewVersion = !string.IsNullOrWhiteSpace(latestVersion) ? latestVersion : fallbackVersion;
            cachedReleaseNotes = !string.IsNullOrWhiteSpace(formattedNotes) ? formattedNotes : fallbackNotes;
        }
        catch
        {
            cachedReleaseNotes = "";
            cachedNewVersion = "";
        }
    }

    private string BuildCommitPreview()
    {
        string commits = RunCmdOutput(
            "git",
            "-C \"" + botDir + "\" log --pretty=format:\"- %h %s\" HEAD..origin/main"
        ).Trim();

        if (!string.IsNullOrWhiteSpace(commits))
        {
            return L("Commits included in this update:\r\n", "이번 업데이트에 포함된 커밋:\r\n") + commits;
        }

        return L(
            "An update is available, but no release notes or commit summary were found.",
            "업데이트가 가능하지만 릴리즈 노트나 커밋 요약을 찾지 못했습니다."
        );
    }

    private DialogResult ShowUpdateDialog()
    {
        var form = new Form()
        {
            Text = L("Update Available", "업데이트 가능"),
            Width = 500, Height = 450,
            StartPosition = FormStartPosition.CenterScreen,
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false, MinimizeBox = false,
            BackColor = Color.FromArgb(30, 30, 30),
            ForeColor = Color.White,
        };
        int val = 1;
        DwmSetWindowAttribute(form.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref val, sizeof(int));

        DialogResult dialogResult = DialogResult.No;

        string versionText = string.IsNullOrEmpty(cachedNewVersion) ? "" : currentVersion + " → " + cachedNewVersion;
        var versionLabel = new Label()
        {
            Text = versionText, Left = 20, Top = 15, Width = 440, Height = 24,
            Font = new Font(FontFamily.GenericSansSerif, 12, FontStyle.Bold),
            ForeColor = Color.White, BackColor = Color.Transparent
        };
        form.Controls.Add(versionLabel);

        var descLabel = new Label()
        {
            Text = L("The bot will restart after updating.", "업데이트 후 봇이 재시작됩니다."),
            Left = 20, Top = 42, Width = 440, Height = 20,
            ForeColor = Color.Gray, BackColor = Color.Transparent,
            Font = new Font(FontFamily.GenericSansSerif, 9)
        };
        form.Controls.Add(descLabel);

        var notesBox = new TextBox()
        {
            Left = 20, Top = 70, Width = 440, Height = 280,
            Multiline = true, ReadOnly = true,
            ScrollBars = ScrollBars.Vertical,
            Text = cachedReleaseNotes,
            BackColor = Color.FromArgb(45, 45, 45), ForeColor = Color.White,
            Font = new Font("Consolas", 9),
            BorderStyle = BorderStyle.None,
        };
        form.Controls.Add(notesBox);

        var updateBtn = new Button()
        {
            Text = L("Update", "업데이트"), Left = 20, Top = 365, Width = 215, Height = 36,
            FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(88, 101, 242), ForeColor = Color.White,
            Font = new Font(FontFamily.GenericSansSerif, 10, FontStyle.Bold)
        };
        updateBtn.FlatAppearance.BorderSize = 0;
        updateBtn.Click += (s, ev) => { dialogResult = DialogResult.Yes; form.Close(); };
        form.Controls.Add(updateBtn);

        var cancelBtn = new Button()
        {
            Text = L("Cancel", "취소"), Left = 245, Top = 365, Width = 215, Height = 36,
            FlatStyle = FlatStyle.Flat, BackColor = Color.FromArgb(55, 55, 55), ForeColor = Color.White,
            Font = new Font(FontFamily.GenericSansSerif, 10)
        };
        cancelBtn.FlatAppearance.BorderSize = 0;
        cancelBtn.Click += (s, ev) => { form.Close(); };
        form.Controls.Add(cancelBtn);

        form.ShowDialog();
        form.Dispose();
        return dialogResult;
    }

    private Form ShowUpdateProgressWindow(out TextBox logBox)
    {
        var form = new Form()
        {
            Text = L("Updating Codex Discord", "Codex Discord 업데이트 중"),
            Width = 620,
            Height = 460,
            StartPosition = FormStartPosition.CenterScreen,
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false,
            MinimizeBox = false,
            BackColor = Color.FromArgb(30, 30, 30),
            ForeColor = Color.White,
        };
        int val = 1;
        DwmSetWindowAttribute(form.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref val, sizeof(int));

        var titleLabel = new Label()
        {
            Text = L("Update in progress...", "업데이트 진행 중..."),
            Left = 20, Top = 16, Width = 560, Height = 24,
            Font = new Font(FontFamily.GenericSansSerif, 12, FontStyle.Bold),
            ForeColor = Color.White, BackColor = Color.Transparent
        };
        form.Controls.Add(titleLabel);

        var descLabel = new Label()
        {
            Text = L("The log below shows each update step and command output.", "아래 로그에 업데이트 단계와 명령 출력이 표시됩니다."),
            Left = 20, Top = 44, Width = 560, Height = 20,
            ForeColor = Color.Gray, BackColor = Color.Transparent,
            Font = new Font(FontFamily.GenericSansSerif, 9)
        };
        form.Controls.Add(descLabel);

        logBox = new TextBox()
        {
            Left = 20, Top = 74, Width = 560, Height = 330,
            Multiline = true, ReadOnly = true,
            ScrollBars = ScrollBars.Vertical,
            BackColor = Color.FromArgb(45, 45, 45), ForeColor = Color.White,
            Font = new Font("Consolas", 9),
            BorderStyle = BorderStyle.None,
        };
        form.Controls.Add(logBox);

        form.Show();
        form.BringToFront();
        Application.DoEvents();
        return form;
    }

    private void AppendUpdateLog(TextBox logBox, string text)
    {
        if (logBox == null || string.IsNullOrEmpty(text)) return;
        logBox.AppendText(text.Replace("\r\n", "\n").Replace("\n", Environment.NewLine));
        if (!text.EndsWith("\n")) logBox.AppendText(Environment.NewLine);
        logBox.SelectionStart = logBox.TextLength;
        logBox.ScrollToCaret();
        Application.DoEvents();
    }

    private string RunCmdCombined(string fileName, string arguments, out int exitCode)
    {
        exitCode = -1;
        try
        {
            var proc = new Process();
            proc.StartInfo.FileName = fileName;
            proc.StartInfo.Arguments = arguments;
            proc.StartInfo.UseShellExecute = false;
            proc.StartInfo.RedirectStandardOutput = true;
            proc.StartInfo.RedirectStandardError = true;
            proc.StartInfo.CreateNoWindow = true;
            proc.StartInfo.WorkingDirectory = botDir;
            proc.Start();
            string output = proc.StandardOutput.ReadToEnd();
            string error = proc.StandardError.ReadToEnd();
            proc.WaitForExit();
            exitCode = proc.ExitCode;
            return (output + error).Trim();
        }
        catch (Exception ex)
        {
            return ex.Message;
        }
    }

    private void PerformUpdate(object sender, EventArgs e)
    {
        DialogResult result;
        if (!string.IsNullOrEmpty(cachedReleaseNotes))
        {
            result = ShowUpdateDialog();
        }
        else
        {
            result = MessageBox.Show(
                L("Do you want to update to the latest version? The bot will restart after updating.",
                  "최신 버전으로 업데이트하시겠습니까? 업데이트 후 봇이 재시작됩니다."),
                L("Update Available", "업데이트 가능"),
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question);
        }

        if (result != DialogResult.Yes) return;

        TextBox logBox;
        Form progressForm = ShowUpdateProgressWindow(out logBox);
        AppendUpdateLog(logBox, L("Starting update...", "업데이트를 시작합니다..."));

        bool wasRunning = IsRunning();
        if (wasRunning)
        {
            AppendUpdateLog(logBox, L("Stopping running bot...", "실행 중인 봇을 중지합니다..."));
            KillBot();
            Thread.Sleep(2000);
        }

        bool hasLocalChanges = !string.IsNullOrWhiteSpace(
            RunCmdOutput("git", "-C \"" + botDir + "\" status --porcelain"));
        if (hasLocalChanges)
        {
            AppendUpdateLog(logBox, L("Stashing local changes...", "로컬 변경사항을 stash 합니다..."));
            int stashCode;
            string stashOutput = RunCmdCombined("git", "-C \"" + botDir + "\" stash push -u -m \"codex-discord-auto-update\"", out stashCode);
            if (!string.IsNullOrWhiteSpace(stashOutput)) AppendUpdateLog(logBox, stashOutput);
        }

        AppendUpdateLog(logBox, L("Fetching latest changes...", "최신 변경사항을 가져옵니다..."));
        int fetchCode;
        string fetchOutput = RunCmdCombined("git", "-C \"" + botDir + "\" fetch origin main --tags", out fetchCode);
        if (!string.IsNullOrWhiteSpace(fetchOutput)) AppendUpdateLog(logBox, fetchOutput);

        AppendUpdateLog(logBox, L("Resetting to origin/main...", "origin/main 기준으로 맞춥니다..."));
        int resetCode;
        string pullOutput = RunCmdCombined("git", "-C \"" + botDir + "\" reset --hard origin/main", out resetCode);
        if (!string.IsNullOrWhiteSpace(pullOutput)) AppendUpdateLog(logBox, pullOutput);

        string afterPull = RunCmdOutput("git", "-C \"" + botDir + "\" rev-parse HEAD").Trim();
        string remote = RunCmdOutput("git", "-C \"" + botDir + "\" rev-parse origin/main").Trim();
        if (resetCode != 0 || (!string.IsNullOrEmpty(afterPull) && !string.IsNullOrEmpty(remote) && afterPull != remote))
        {
            if (hasLocalChanges)
            {
                AppendUpdateLog(logBox, L("Restoring stashed changes...", "stash 변경사항을 복원합니다..."));
                int popCode;
                string popOutput = RunCmdCombined("git", "-C \"" + botDir + "\" stash pop", out popCode);
                if (!string.IsNullOrWhiteSpace(popOutput)) AppendUpdateLog(logBox, popOutput);
            }
            progressForm.Close();
            MessageBox.Show(
                L("Update failed. git reset failed:\n", "업데이트 실패. git reset이 실패했습니다:\n") + pullOutput,
                L("Update Failed", "업데이트 실패"),
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            if (wasRunning) StartBot(null, null);
            return;
        }

        if (hasLocalChanges)
        {
            AppendUpdateLog(logBox, L("Restoring stashed changes...", "stash 변경사항을 복원합니다..."));
            int popCode;
            string popOutput = RunCmdCombined("git", "-C \"" + botDir + "\" stash pop", out popCode);
            if (!string.IsNullOrWhiteSpace(popOutput)) AppendUpdateLog(logBox, popOutput);
        }

        AppendUpdateLog(logBox, L("Installing npm dependencies...", "npm 의존성을 설치합니다..."));
        int installCode;
        string installOutput = RunCmdCombined("cmd.exe", "/c cd /d \"" + botDir + "\" && npm install", out installCode);
        if (!string.IsNullOrWhiteSpace(installOutput)) AppendUpdateLog(logBox, installOutput);
        if (installCode != 0)
        {
            progressForm.Close();
            MessageBox.Show(
                L("Update failed during npm install.", "npm install 중 업데이트가 실패했습니다."),
                L("Update Failed", "업데이트 실패"),
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            if (wasRunning) StartBot(null, null);
            return;
        }

        AppendUpdateLog(logBox, L("Rebuilding better-sqlite3...", "better-sqlite3를 다시 빌드합니다..."));
        int rebuildCode;
        string rebuildOutput = RunCmdCombined("cmd.exe", "/c cd /d \"" + botDir + "\" && npm rebuild better-sqlite3", out rebuildCode);
        if (!string.IsNullOrWhiteSpace(rebuildOutput)) AppendUpdateLog(logBox, rebuildOutput);
        if (rebuildCode != 0)
        {
            progressForm.Close();
            MessageBox.Show(
                L("Update failed during native module rebuild.", "네이티브 모듈 재빌드 중 업데이트가 실패했습니다."),
                L("Update Failed", "업데이트 실패"),
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            if (wasRunning) StartBot(null, null);
            return;
        }

        AppendUpdateLog(logBox, L("Building project...", "프로젝트를 빌드합니다..."));
        int buildCode;
        string buildOutput = RunCmdCombined("cmd.exe", "/c cd /d \"" + botDir + "\" && npm run build", out buildCode);
        if (!string.IsNullOrWhiteSpace(buildOutput)) AppendUpdateLog(logBox, buildOutput);
        if (buildCode != 0)
        {
            progressForm.Close();
            MessageBox.Show(
                L("Update failed during build.", "빌드 중 업데이트가 실패했습니다."),
                L("Update Failed", "업데이트 실패"),
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            if (wasRunning) StartBot(null, null);
            return;
        }

        currentVersion = GetVersion();
        updateAvailable = false;
        AppendUpdateLog(logBox, L("Updated to version: ", "업데이트된 버전: ") + currentVersion);

        // Tray exe 재컴파일 및 재시작
        // 실행 중인 자기 자신은 삭제 불가하므로 bat 스크립트로 대기 후 교체
        string trayExe = Application.ExecutablePath;
        string trayExeName = Path.GetFileName(trayExe);
        string traySrc = Path.Combine(Path.GetDirectoryName(trayExe), "CodexBotTray.cs");
        string updateBat = Path.Combine(botDir, ".tray-update.bat");

        if (File.Exists(traySrc))
        {
            string updateLog = Path.Combine(botDir, "update.log");
            AppendUpdateLog(logBox, L("Preparing tray restart script...", "트레이 재시작 스크립트를 준비합니다..."));
            AppendUpdateLog(logBox, L("Remaining tray compile/restart log will be written to: ", "남은 트레이 컴파일/재시작 로그 위치: ") + updateLog);
            string batContent =
                "@echo off\r\n" +
                "setlocal enabledelayedexpansion\r\n" +
                "set \"LOG=" + updateLog + "\"\r\n" +
                "echo [%date% %time%] Update started > \"%LOG%\"\r\n" +
                ":: Kill all tray processes and wait\r\n" +
                "taskkill /f /im \"" + trayExeName + "\" >nul 2>&1\r\n" +
                "timeout /t 3 /nobreak >nul\r\n" +
                ":: Delete old exe\r\n" +
                "del \"" + trayExe + "\" >nul 2>&1\r\n" +
                "set \"CSC=\"\r\n" +
                "if exist \"%WINDIR%\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe\" set \"CSC=%WINDIR%\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe\"\r\n" +
                "if \"!CSC!\"==\"\" if exist \"%WINDIR%\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe\" set \"CSC=%WINDIR%\\Microsoft.NET\\Framework\\v4.0.30319\\csc.exe\"\r\n" +
                "if \"!CSC!\"==\"\" (\r\n" +
                "    echo [%date% %time%] ERROR: csc.exe not found >> \"%LOG%\"\r\n" +
                "    goto :done\r\n" +
                ")\r\n" +
                "for %%d in (\"!CSC!\") do set \"CSC_DIR=%%~dpd\"\r\n" +
                "echo [%date% %time%] Compiling with !CSC! >> \"%LOG%\"\r\n" +
                "\"!CSC!\" /nologo /target:winexe /out:\"" + trayExe + "\" /reference:\"!CSC_DIR!System.Windows.Forms.dll\" /reference:\"!CSC_DIR!System.Drawing.dll\" /reference:\"!CSC_DIR!System.Web.Extensions.dll\" \"" + traySrc + "\" >> \"%LOG%\" 2>&1\r\n" +
                "if exist \"" + trayExe + "\" (\r\n" +
                "    echo [%date% %time%] Compile OK, restarting >> \"%LOG%\"\r\n" +
                "    start \"\" \"" + trayExe + "\" --show\r\n" +
                ") else (\r\n" +
                "    echo [%date% %time%] ERROR: Compile failed >> \"%LOG%\"\r\n" +
                ")\r\n" +
                ":done\r\n" +
                "del \"" + updateBat + "\" >nul 2>&1\r\n";

            File.WriteAllText(updateBat, batContent);

            var psi = new ProcessStartInfo("cmd.exe", "/c \"" + updateBat + "\"")
            {
                WindowStyle = ProcessWindowStyle.Hidden,
                CreateNoWindow = true,
                UseShellExecute = false,
            };
            Process.Start(psi);

            // 자기 자신 종료 (bat이 대기 후 처리)
            AppendUpdateLog(logBox, L("Restarting tray app...", "트레이 앱을 재시작합니다..."));
            trayIcon.Visible = false;
            Application.Exit();
            return;
        }

        // traySrc 없으면 (비정상 상황) 그냥 봇만 재시작
        if (wasRunning)
        {
            StartBot(null, null);
        }

        progressForm.Close();
        MessageBox.Show(L("Updated to version: ", "업데이트 완료: ") + currentVersion,
            L("Update Complete", "업데이트 완료"), MessageBoxButtons.OK, MessageBoxIcon.Information);
        UpdateStatus();
        BuildMenu();
    }

    private string RunCmdOutput(string fileName, string arguments)
    {
        try
        {
            var proc = new Process();
            proc.StartInfo.FileName = fileName;
            proc.StartInfo.Arguments = arguments;
            proc.StartInfo.UseShellExecute = false;
            proc.StartInfo.RedirectStandardOutput = true;
            proc.StartInfo.CreateNoWindow = true;
            proc.StartInfo.WorkingDirectory = botDir;
            proc.Start();
            string output = proc.StandardOutput.ReadToEnd();
            proc.WaitForExit();
            return output;
        }
        catch { return ""; }
    }

    private Bitmap CreateIcon(Color color)
    {
        var bmp = new Bitmap(16, 16);
        using (var g = Graphics.FromImage(bmp))
        using (var brush = new SolidBrush(color))
        {
            g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            g.FillEllipse(brush, 1, 1, 14, 14);
        }
        return bmp;
    }

    private bool IsEnvConfigured()
    {
        if (!File.Exists(envPath)) return false;
        var env = LoadEnv();
        string token = ""; env.TryGetValue("DISCORD_BOT_TOKEN", out token);
        if (token == null || token == "" || token == "your_bot_token_here") return false;
        string guild = ""; env.TryGetValue("DISCORD_GUILD_ID", out guild);
        if (guild == null || guild == "" || guild == "your_server_id_here") return false;
        return true;
    }

    [System.Runtime.InteropServices.DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr handle);

    private void SetTrayIcon(Color color)
    {
        // Skip if color hasn't changed — avoid GDI+ handle accumulation
        if (color == lastIconColor) return;
        lastIconColor = color;

        var bmp = CreateIcon(color);
        IntPtr newHIcon = bmp.GetHicon();
        bmp.Dispose();

        // Destroy previous native icon handle to prevent GDI+ leak
        IntPtr oldHIcon = lastHIcon;
        var oldIcon = trayIcon.Icon;

        trayIcon.Icon = Icon.FromHandle(newHIcon);
        lastHIcon = newHIcon;

        // Dispose managed Icon wrapper, then destroy old native handle
        if (oldIcon != null) { try { oldIcon.Dispose(); } catch { } }
        if (oldHIcon != IntPtr.Zero) { try { DestroyIcon(oldHIcon); } catch { } }
    }

    /// <summary>
    /// Updates tray icon and tooltip. Returns true if status actually changed.
    /// </summary>
    private bool UpdateStatus()
    {
        bool running = IsRunning();
        bool hasEnv = IsEnvConfigured();

        Color color;
        string text;
        if (!hasEnv)
        {
            color = Color.Orange;
            text = L("Codex Discord Bot: Setup Required", "Codex Discord Bot: 설정 필요");
        }
        else if (running)
        {
            color = Color.LimeGreen;
            text = L("Codex Discord Bot: Running", "Codex Discord Bot: 실행 중");
        }
        else
        {
            color = Color.Red;
            text = L("Codex Discord Bot: Stopped", "Codex Discord Bot: 중지됨");
        }

        bool changed = (text != lastStatusText);
        SetTrayIcon(color);
        trayIcon.Text = text;
        lastStatusText = text;
        return changed;
    }

    private void BuildMenu()
    {
        bool running = IsRunning();
        bool hasEnv = IsEnvConfigured();

        var oldMenu = trayIcon.ContextMenuStrip;
        var menu = new ContextMenuStrip();

        if (!hasEnv)
        {
            var noEnv = new ToolStripMenuItem(L("Setup Required", "설정 필요")) { Enabled = false };
            menu.Items.Add(noEnv);
            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(L("Setup...", "설정..."), null, OpenSettings);
        }
        else
        {
            var status = new ToolStripMenuItem(running ? L("Running", "실행 중") : L("Stopped", "중지됨")) { Enabled = false };
            menu.Items.Add(status);
            menu.Items.Add(new ToolStripSeparator());

            if (running)
            {
                menu.Items.Add(L("Stop Bot", "봇 중지"), null, StopBot);
                menu.Items.Add(L("Restart Bot", "봇 재시작"), null, RestartBot);
            }
            else
            {
                menu.Items.Add(L("Start Bot", "봇 시작"), null, StartBot);
            }

            menu.Items.Add(new ToolStripSeparator());
            menu.Items.Add(L("Settings...", "설정..."), null, OpenSettings);
            menu.Items.Add(L("View Log", "로그 보기"), null, OpenLog);
            menu.Items.Add(L("Open Folder", "폴더 열기"), null, OpenFolder);
        }

        menu.Items.Add(new ToolStripSeparator());

        // Auto-start toggle
        var autoStartItem = new ToolStripMenuItem(L("Auto Run on Startup", "시작 시 자동 실행"));
        autoStartItem.Checked = IsAutoStartEnabled();
        autoStartItem.Click += ToggleAutoStart;
        menu.Items.Add(autoStartItem);

        // Language toggle in menu
        var langItem = new ToolStripMenuItem(isKorean ? "Language: KR" : "Language: EN");
        var enItem = new ToolStripMenuItem("English") { Checked = !isKorean };
        enItem.Click += (s, ev) => { SetLanguage(false); };
        var krItem = new ToolStripMenuItem("한국어") { Checked = isKorean };
        krItem.Click += (s, ev) => { SetLanguage(true); };
        langItem.DropDownItems.Add(enItem);
        langItem.DropDownItems.Add(krItem);
        menu.Items.Add(langItem);

        var versionItem = new ToolStripMenuItem(L("Version: ", "버전: ") + currentVersion) { Enabled = false };
        menu.Items.Add(versionItem);

        if (updateAvailable)
        {
            menu.Items.Add(L("Update Available", "업데이트 가능"), null, PerformUpdate);
        }
        else
        {
            menu.Items.Add(L("Check for Updates", "업데이트 확인"), null, (s, ev) => {
                CheckForUpdates();
                if (updateAvailable)
                {
                    BuildMenu();
                }
                else
                {
                    MessageBox.Show(
                        L("You are running the latest version.", "최신 버전을 사용 중입니다."),
                        L("No Updates", "업데이트 없음"),
                        MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
            });
        }

        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(L("Quit", "종료"), null, QuitAll);

        trayIcon.ContextMenuStrip = menu;
        if (oldMenu != null)
        {
            try
            {
                foreach (ToolStripItem item in oldMenu.Items) { try { item.Dispose(); } catch { } }
                oldMenu.Dispose();
            }
            catch { }
        }
    }

    private void StartBot(object sender, EventArgs e)
    {
        botStarting = true;
        RebuildControlPanel();
        KillBot();
        // Copy node.exe as CodexBot.exe so it shows as "CodexBot" in Task Manager
        string codexBotExe = Path.Combine(botDir, "CodexBot.exe");
        try
        {
            string whereOut = RunCmdOutput("where", "node").Trim();
            string nodeExe = whereOut.Split(new[] { '\r', '\n' }, StringSplitOptions.RemoveEmptyEntries)[0].Trim();
            if (File.Exists(nodeExe))
            {
                if (!File.Exists(codexBotExe) ||
                    File.GetLastWriteTime(nodeExe) > File.GetLastWriteTime(codexBotExe))
                {
                    File.Copy(nodeExe, codexBotExe, true);
                }
            }
        }
        catch { }
        // Use absolute paths so auto-start still works if the install path contains spaces
        string botExePath = File.Exists(codexBotExe) ? "\"" + codexBotExe + "\"" : "node";
        string lockFile = Path.Combine(botDir, ".bot.lock");
        string logFile = Path.Combine(botDir, "bot.log");
        string entryScript = Path.Combine(botDir, "dist", "index.js");
        // Run bot hidden via vbs. The bot process writes .bot.lock with its own pid.
        string vbs = Path.Combine(botDir, ".bot-start.vbs");
        string cmd =
            "cmd /c cd /d \"" + botDir + "\"" +
            " & " + botExePath + " \"" + entryScript + "\" >> \"" + logFile + "\" 2>&1" +
            " & del \"" + lockFile + "\"";
        File.WriteAllText(vbs, "Set ws = CreateObject(\"WScript.Shell\")\nws.Run \"" + cmd.Replace("\"", "\"\"") + "\", 0, False\n");
        Process.Start("wscript", "\"" + vbs + "\"");
        // Wait for bot to start, then show notification
        System.Windows.Forms.Timer waitTimer = new System.Windows.Forms.Timer();
        waitTimer.Interval = 1000;
        int waitCount = 0;
        waitTimer.Tick += (s2, e2) => {
            waitCount++;
            bool nowRunning = IsRunning();
            if (nowRunning)
            {
                waitTimer.Stop();
                botStarting = false;
                try { File.Delete(vbs); } catch { }
                UpdateStatus();
                BuildMenu();
                RebuildControlPanel();
                trayIcon.BalloonTipTitle = L("Codex Discord Bot Started", "Codex Discord Bot 시작됨");
                trayIcon.BalloonTipText = L("Bot is running. Click tray icon to manage.",
                                             "봇이 실행 중입니다. 트레이 아이콘을 클릭하여 관리하세요.");
                trayIcon.BalloonTipIcon = ToolTipIcon.Info;
                trayIcon.ShowBalloonTip(3000);
                trayIcon.BalloonTipClicked += (s3, e3) => { ShowControlPanel(); };
            }
            else if (waitCount > 10)
            {
                waitTimer.Stop();
                botStarting = false;
                try { File.Delete(vbs); } catch { }
                UpdateStatus();
                BuildMenu();
                RebuildControlPanel();
            }
        };
        waitTimer.Start();
    }

    private void KillBot()
    {
        // Kill CodexBot.exe process (copied from node.exe with custom name)
        try
        {
            foreach (var proc in Process.GetProcessesByName("CodexBot"))
            {
                try { proc.Kill(); proc.WaitForExit(3000); } catch { }
            }
        }
        catch { }
        // Fallback: kill any node.exe running dist/index.js (in case CodexBot.exe wasn't used)
        try
        {
            var proc = new Process();
            proc.StartInfo.FileName = "powershell";
            proc.StartInfo.Arguments = "-NoProfile -Command \"Get-WmiObject Win32_Process | Where-Object { $_.CommandLine -like '*dist/index.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }\"";
            proc.StartInfo.UseShellExecute = false;
            proc.StartInfo.CreateNoWindow = true;
            proc.Start();
            proc.WaitForExit(10000);
        }
        catch { }
        string lockFile = Path.Combine(botDir, ".bot.lock");
        try { File.Delete(lockFile); } catch { }
    }

    private bool IsAutoStartEnabled()
    {
        try
        {
            var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(
                "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run", false);
            if (key == null) return false;
            object val = key.GetValue(taskName);
            key.Close();
            return val != null;
        }
        catch { return false; }
    }

    private void ToggleAutoStart(object sender, EventArgs e)
    {
        try
        {
            var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(
                "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run", true);
            if (key == null) return;
            if (IsAutoStartEnabled())
            {
                key.DeleteValue(taskName, false);
            }
            else
            {
                key.SetValue(taskName, "\"" + Application.ExecutablePath + "\"");
            }
            key.Close();
        }
        catch { }
        BuildMenu();
    }

    private void StopBot(object sender, EventArgs e)
    {
        KillBot();
        Thread.Sleep(1000);
        UpdateStatus();
        BuildMenu();
    }

    private void RestartBot(object sender, EventArgs e)
    {
        KillBot();
        Thread.Sleep(2000);
        StartBot(null, null);
    }

    private void OpenLog(object sender, EventArgs e)
    {
        string logPath = Path.Combine(botDir, "bot.log");
        if (!File.Exists(logPath))
            File.Create(logPath).Close();
        Process.Start("notepad.exe", "\"" + logPath + "\"");
    }

    private void OpenFolder(object sender, EventArgs e)
    {
        Process.Start("explorer.exe", botDir);
    }

    private void OpenSettings(object sender, EventArgs e)
    {
        var env = LoadEnv();

        var form = new Form()
        {
            Text = L("Codex Discord Bot Settings", "Codex Discord Bot 설정"),
            Width = 520,
            Height = 470,
            StartPosition = FormStartPosition.CenterScreen,
            FormBorderStyle = FormBorderStyle.FixedDialog,
            MaximizeBox = false,
            MinimizeBox = false,
            BackColor = BgDark,
            ForeColor = FgWhite,
        };
        SetDarkTitleBar(form);

        var title = new Label()
        {
            Text = L("Settings", "설정"),
            Left = 16,
            Top = 14,
            Width = 200,
            Height = 24,
            Font = UiFont(15f, FontStyle.Bold),
            ForeColor = FgWhite,
            BackColor = Color.Transparent
        };
        form.Controls.Add(title);

        var sub = new Label()
        {
            Text = L("Only the values needed to run the bot.", "봇 실행에 필요한 값만 먼저 보여줍니다."),
            Left = 16,
            Top = 38,
            Width = 420,
            Height = 16,
            Font = UiFont(8.6f),
            ForeColor = FgGray,
            BackColor = Color.Transparent
        };
        form.Controls.Add(sub);

        var guideLink = new LinkLabel()
        {
            Text = L("Open setup guide", "설정 가이드 열기"),
            Left = 360,
            Top = 18,
            Width = 130,
            Height = 18,
            LinkColor = LinkBlue,
            BackColor = Color.Transparent
        };
        guideLink.LinkClicked += (s, ev) => { Process.Start("https://github.com/chadingTV/codex-discord/blob/main/SETUP.md"); };
        form.Controls.Add(guideLink);

        var exampleValues = new System.Collections.Generic.HashSet<string>() {
            "your_bot_token_here", "your_server_id_here", "your_user_id_here",
            "/Users/yourname/projects", "/Users/you/projects", "C:\\Users\\yourname\\projects"
        };

        Func<string, string, int, TextBox> makeTextBox = (key, placeholder, top) =>
        {
            var tb = new TextBox()
            {
                Left = 16,
                Top = top,
                Width = 476,
                Height = 30,
                BackColor = BgPanel,
                ForeColor = FgWhite,
                BorderStyle = BorderStyle.FixedSingle,
                Font = UiFont(9.6f)
            };
            string val = "";
            env.TryGetValue(key, out val);
            if (val != null && exampleValues.Contains(val)) val = "";

            if (key == "DISCORD_BOT_TOKEN" && !string.IsNullOrWhiteSpace(val) && val.Length > 10)
            {
                tb.HandleCreated += (s2, e2) => {
                    SendMessage(((TextBox)s2).Handle, EM_SETCUEBANNER, IntPtr.Zero,
                        "****" + val.Substring(val.Length - 6) + L(" (enter full token to change)", " (변경하려면 전체 토큰 입력)"));
                };
            }
            else if (!string.IsNullOrWhiteSpace(val))
            {
                tb.Text = val;
            }
            else
            {
                tb.HandleCreated += (s2, e2) => {
                    SendMessage(((TextBox)s2).Handle, EM_SETCUEBANNER, IntPtr.Zero, placeholder);
                };
            }

            return tb;
        };

        int y = 72;
        var botTokenLabel = new Label() { Text = "Discord Bot Token", Left = 16, Top = y, Width = 300, Height = 16, Font = UiFont(8.8f, FontStyle.Bold), ForeColor = FgWhite, BackColor = Color.Transparent };
        form.Controls.Add(botTokenLabel);
        y += 20;
        var botTokenBox = makeTextBox("DISCORD_BOT_TOKEN", L("Paste your bot token here", "봇 토큰을 여기에 붙여넣으세요"), y);
        form.Controls.Add(botTokenBox);
        y += 42;

        var guildLabel = new Label() { Text = L("Discord Server ID", "Discord 서버 ID"), Left = 16, Top = y, Width = 300, Height = 16, Font = UiFont(8.8f, FontStyle.Bold), ForeColor = FgWhite, BackColor = Color.Transparent };
        form.Controls.Add(guildLabel);
        y += 20;
        var guildBox = makeTextBox("DISCORD_GUILD_ID", L("Right-click server > Copy Server ID", "서버 우클릭 > 서버 ID 복사"), y);
        form.Controls.Add(guildBox);
        y += 42;

        var usersLabel = new Label() { Text = L("Allowed User IDs", "허용 사용자 ID"), Left = 16, Top = y, Width = 300, Height = 16, Font = UiFont(8.8f, FontStyle.Bold), ForeColor = FgWhite, BackColor = Color.Transparent };
        form.Controls.Add(usersLabel);
        y += 20;
        var usersBox = makeTextBox("ALLOWED_USER_IDS", L("e.g. 123456789,987654321", "예: 123456789,987654321"), y);
        form.Controls.Add(usersBox);
        y += 42;

        var baseDirLabel = new Label() { Text = L("Base Project Folder", "기본 프로젝트 폴더"), Left = 16, Top = y, Width = 300, Height = 16, Font = UiFont(8.8f, FontStyle.Bold), ForeColor = FgWhite, BackColor = Color.Transparent };
        form.Controls.Add(baseDirLabel);
        y += 20;

        var baseDirBox = makeTextBox("BASE_PROJECT_DIR", L("e.g. C:\\Users\\you\\projects", "예: C:\\Users\\you\\projects"), y);
        baseDirBox.Width = 372;
        form.Controls.Add(baseDirBox);

        var browseBtn = MakeDarkButton(L("Browse", "찾아보기"), 392, y - 1, 100, 32, BgButton, FgWhite);
        browseBtn.Click += (s, ev) =>
        {
            using (var fbd = new FolderBrowserDialog())
            {
                fbd.Description = L("Select Base Project Directory", "기본 프로젝트 폴더 선택");
                if (!string.IsNullOrWhiteSpace(baseDirBox.Text) && Directory.Exists(baseDirBox.Text))
                    fbd.SelectedPath = baseDirBox.Text;
                if (fbd.ShowDialog() == DialogResult.OK)
                    baseDirBox.Text = fbd.SelectedPath;
            }
        };
        form.Controls.Add(browseBtn);
        y += 48;

        form.Controls.Add(new Label() { Left = 16, Top = y, Width = 476, Height = 1, BackColor = SepColor });
        y += 14;

        string showCostVal = "true";
        env.TryGetValue("SHOW_COST", out showCostVal);
        if (showCostVal == null) showCostVal = "true";
        bool showCostEnabled = (showCostVal.ToLower() != "false");

        var showCostCheck = new CheckBox()
        {
            Text = L("Show estimated cost", "예상 비용 표시"),
            Left = 16,
            Top = y,
            Width = 200,
            Height = 20,
            ForeColor = FgWhite,
            BackColor = Color.Transparent,
            Font = UiFont(8.8f),
            Checked = showCostEnabled
        };
        form.Controls.Add(showCostCheck);

        var autoStartCheck = new CheckBox()
        {
            Text = L("Run on Windows startup", "윈도우 시작 시 실행"),
            Left = 240,
            Top = y,
            Width = 220,
            Height = 20,
            ForeColor = FgWhite,
            BackColor = Color.Transparent,
            Font = UiFont(8.8f),
            Checked = IsAutoStartEnabled()
        };
        form.Controls.Add(autoStartCheck);
        y += 28;

        var note = new Label()
        {
            Text = L("Rate limit stays at the saved value unless you edit .env directly.", "요청 제한은 .env를 직접 수정하지 않으면 기존 값을 유지합니다."),
            Left = 16,
            Top = y,
            Width = 476,
            Height = 16,
            ForeColor = FgDimGray,
            BackColor = Color.Transparent,
            Font = UiFont(8.0f)
        };
        form.Controls.Add(note);
        y += 36;

        var saveBtn = MakeDarkButton(L("Save", "저장"), 316, y, 84, 34, AccentBlue, Color.White);
        var cancelBtn = MakeDarkButton(L("Cancel", "취소"), 408, y, 84, 34, BgButton, FgWhite);

        saveBtn.Click += (s, ev) =>
        {
            string tokenValue = botTokenBox.Text.Trim();
            string guildValue = guildBox.Text.Trim();
            string usersValue = usersBox.Text.Trim();
            string baseDirValue = baseDirBox.Text.Trim();

            if (string.IsNullOrWhiteSpace(tokenValue))
            {
                string existing = "";
                env.TryGetValue("DISCORD_BOT_TOKEN", out existing);
                tokenValue = existing ?? "";
            }

            if (string.IsNullOrWhiteSpace(tokenValue) || string.IsNullOrWhiteSpace(guildValue) || string.IsNullOrWhiteSpace(usersValue))
            {
                MessageBox.Show(
                    L("Bot Token, Guild ID (Server ID), and User IDs are required.",
                      "Bot Token, Guild ID (서버 ID), User IDs는 필수 항목입니다."),
                    L("Required Fields Missing", "필수 항목 누락"), MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            var saveEnv = new Dictionary<string, string>(env, StringComparer.OrdinalIgnoreCase);
            saveEnv["DISCORD_BOT_TOKEN"] = tokenValue;
            saveEnv["DISCORD_GUILD_ID"] = guildValue;
            saveEnv["ALLOWED_USER_IDS"] = usersValue;
            saveEnv["BASE_PROJECT_DIR"] = baseDirValue;
            if (!saveEnv.ContainsKey("RATE_LIMIT_PER_MINUTE") || string.IsNullOrWhiteSpace(saveEnv["RATE_LIMIT_PER_MINUTE"]))
                saveEnv["RATE_LIMIT_PER_MINUTE"] = "10";
            saveEnv["SHOW_COST"] = showCostCheck.Checked ? "true" : "false";

            string[] orderedKeys = new string[] {
                "DISCORD_BOT_TOKEN",
                "DISCORD_GUILD_ID",
                "ALLOWED_USER_IDS",
                "BASE_PROJECT_DIR",
                "RATE_LIMIT_PER_MINUTE",
                "SHOW_COST"
            };

            using (var sw = new StreamWriter(envPath, false))
            {
                foreach (string key in orderedKeys)
                {
                    string value = "";
                    saveEnv.TryGetValue(key, out value);
                    sw.WriteLine(key + "=" + (value ?? ""));
                }

                foreach (var entry in saveEnv)
                {
                    bool alreadyWritten = false;
                    foreach (string key in orderedKeys)
                    {
                        if (string.Equals(key, entry.Key, StringComparison.OrdinalIgnoreCase))
                        {
                            alreadyWritten = true;
                            break;
                        }
                    }
                    if (!alreadyWritten)
                        sw.WriteLine(entry.Key + "=" + (entry.Value ?? ""));
                }
            }

            if (autoStartCheck.Checked != IsAutoStartEnabled())
            {
                ToggleAutoStart(null, null);
            }

            form.DialogResult = DialogResult.OK;
            form.Close();
        };

        cancelBtn.Click += (s, ev) => { form.Close(); };

        form.Controls.Add(saveBtn);
        form.Controls.Add(cancelBtn);
        form.AcceptButton = saveBtn;
        form.CancelButton = cancelBtn;
        form.ShowDialog();

        UpdateStatus();
        BuildMenu();
    }

    private System.Collections.Generic.Dictionary<string, string> LoadEnv()
    {
        var env = new System.Collections.Generic.Dictionary<string, string>();
        if (!File.Exists(envPath)) return env;

        foreach (var line in File.ReadAllLines(envPath))
        {
            string trimmed = line.Trim();
            if (trimmed.StartsWith("#") || !trimmed.Contains("=")) continue;
            int idx = trimmed.IndexOf('=');
            string key = trimmed.Substring(0, idx);
            string val = trimmed.Substring(idx + 1);
            env[key] = val;
        }
        return env;
    }

    private Form controlPanel = null;

    // Dark theme colors
    private static readonly Color BgDark = Color.FromArgb(11, 15, 20);
    private static readonly Color BgPanel = Color.FromArgb(18, 23, 29);
    private static readonly Color BgButton = Color.FromArgb(26, 34, 42);
    private static readonly Color BgRaised = Color.FromArgb(21, 28, 34);
    private static readonly Color BgSelected = Color.FromArgb(30, 40, 52);
    private static readonly Color FgWhite = Color.FromArgb(232, 237, 241);
    private static readonly Color FgGray = Color.FromArgb(145, 156, 166);
    private static readonly Color FgDimGray = Color.FromArgb(101, 112, 122);
    private static readonly Color SepColor = Color.FromArgb(43, 53, 63);
    private static readonly Color BtnStop = Color.FromArgb(78, 45, 47);
    private static readonly Color BtnRestart = Color.FromArgb(44, 52, 61);
    private static readonly Color BtnSettings = Color.FromArgb(24, 35, 47);
    private static readonly Color LinkBlue = Color.FromArgb(121, 165, 220);
    private static readonly Color AccentBlue = Color.FromArgb(93, 142, 206);
    private static readonly Color AccentGreen = Color.FromArgb(101, 176, 124);
    private static readonly Color AccentAmber = Color.FromArgb(214, 171, 96);
    private static readonly Color DangerText = Color.FromArgb(226, 184, 184);

    private Font UiFont(float size, FontStyle style = FontStyle.Regular)
    {
        try { return new Font("Segoe UI", size, style); }
        catch
        {
            try { return new Font("Malgun Gothic", size, style); }
            catch
            {
                try { return new Font("Arial", size, style); }
                catch { return new Font(FontFamily.GenericSansSerif, size, style); }
            }
        }
    }

    private Font DataFont(float size, FontStyle style = FontStyle.Regular)
    {
        try { return new Font("Cascadia Mono", size, style); }
        catch
        {
            try { return new Font("Consolas", size, style); }
            catch { return new Font(FontFamily.GenericSansSerif, size, style); }
        }
    }

    private static Color BlendColor(Color a, Color b, float amount)
    {
        amount = Math.Max(0f, Math.Min(1f, amount));
        return Color.FromArgb(
            (int)Math.Round((a.R * (1f - amount)) + (b.R * amount)),
            (int)Math.Round((a.G * (1f - amount)) + (b.G * amount)),
            (int)Math.Round((a.B * (1f - amount)) + (b.B * amount))
        );
    }

    private static GraphicsPath RoundedRect(Rectangle bounds, int radius)
    {
        var path = new GraphicsPath();
        int d = radius * 2;
        path.AddArc(bounds.X, bounds.Y, d, d, 180, 90);
        path.AddArc(bounds.Right - d, bounds.Y, d, d, 270, 90);
        path.AddArc(bounds.Right - d, bounds.Bottom - d, d, d, 0, 90);
        path.AddArc(bounds.X, bounds.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }

    private static void SetDarkTitleBar(Form form)
    {
        try
        {
            int value = 1;
            DwmSetWindowAttribute(form.Handle, DWMWA_USE_IMMERSIVE_DARK_MODE, ref value, sizeof(int));
        }
        catch { }
    }

    private Button MakeDarkButton(string text, int left, int top, int width, int height, Color bgColor, Color fgColor)
    {
        var btn = new Button()
        {
            Text = text, Left = left, Top = top, Width = width, Height = height,
            FlatStyle = FlatStyle.Flat, BackColor = bgColor, ForeColor = fgColor,
            Font = UiFont(9.0f, FontStyle.Regular),
            Cursor = Cursors.Hand
        };
        btn.FlatAppearance.BorderSize = 1;
        btn.FlatAppearance.BorderColor = BlendColor(bgColor, SepColor, 0.68f);
        btn.FlatAppearance.MouseOverBackColor = BlendColor(bgColor, Color.White, 0.08f);
        btn.FlatAppearance.MouseDownBackColor = BlendColor(bgColor, Color.Black, 0.10f);
        using (var path = RoundedRect(new Rectangle(0, 0, width, height), 6))
            btn.Region = new Region(path);
        return btn;
    }

    private int AddControlPanelTabs(int y, int btnWidth)
    {
        var tabs = new ModeChoice[] {
            new ModeChoice(L("Connect", "연결"), "connect"),
            new ModeChoice(L("Channels", "채널"), "channels"),
            new ModeChoice(L("Agents", "에이전트"), "agents")
        };

        int gap = 6;
        int tabWidth = (btnWidth - (gap * (tabs.Length - 1))) / tabs.Length;
        int x = 25;

        for (int i = 0; i < tabs.Length; i++)
        {
            string tabLabel = tabs[i].Label;
            string tabValue = tabs[i].Value;
            bool active = string.Equals(activeControlPanelTab, tabValue, StringComparison.OrdinalIgnoreCase);
            var tabBtn = MakeDarkButton(
                tabLabel,
                x,
                y,
                tabWidth,
                30,
                active ? BgSelected : BgButton,
                active ? Color.White : FgGray
            );
            tabBtn.FlatAppearance.BorderColor = active ? AccentBlue : SepColor;
            tabBtn.FlatAppearance.BorderSize = 1;
            tabBtn.Click += (s, ev) => {
                activeControlPanelTab = tabValue;
                RebuildControlPanel();
            };
            controlPanel.Controls.Add(tabBtn);

            if (active)
            {
                var activeBar = new Panel()
                {
                    Left = x,
                    Top = y - 2,
                    Width = tabWidth,
                    Height = 3,
                    BackColor = AccentBlue
                };
                controlPanel.Controls.Add(activeBar);
                activeBar.BringToFront();
                tabBtn.BringToFront();
            }
            x += tabWidth + gap;
        }

        return y + 42;
    }

    private void RebuildControlPanelAfterResize()
    {
        if (controlPanel == null || controlPanel.IsDisposed) return;

        int currentWidth = controlPanel.ClientSize.Width;
        if (Math.Abs(currentWidth - lastControlPanelClientWidth) < 8) return;

        RebuildControlPanel();
    }

    private void ShowControlPanel()
    {
        // If already open, bring to front
        if (controlPanel != null && !controlPanel.IsDisposed)
        {
            controlPanel.Activate();
            return;
        }

        var workArea = Screen.PrimaryScreen.WorkingArea;
        int panelWidth = Math.Max(680, Math.Min(980, workArea.Width - 40));
        int panelHeight = Math.Max(620, Math.Min(760, workArea.Height - 40));

        controlPanel = new Form()
        {
            Text = "Codex Discord Bot",
            Width = panelWidth,
            Height = panelHeight,
            StartPosition = FormStartPosition.CenterScreen,
            FormBorderStyle = FormBorderStyle.Sizable,
            MaximizeBox = true,
            MinimizeBox = false,
            BackColor = BgDark,
            ForeColor = FgWhite,
            AutoScroll = true,
            MinimumSize = new Size(640, 560),
            SizeGripStyle = SizeGripStyle.Show,
        };

        string icoPath = Path.Combine(botDir, "docs", "icon.ico");
        if (File.Exists(icoPath))
            controlPanel.Icon = new Icon(icoPath);

        SetDarkTitleBar(controlPanel);
        controlPanel.ResizeEnd += (s, e) => { RebuildControlPanelAfterResize(); };

        RebuildControlPanel();
        if (usageLastFetched == null || (DateTime.Now - usageLastFetched.Value).TotalMinutes > 5)
            RefreshUsageAsync(true);
        if (registryLastFetched == null || (DateTime.Now - registryLastFetched.Value).TotalSeconds > 20)
            RefreshRegistrySnapshotAsync(true);
        controlPanel.ShowDialog();
        controlPanel = null;
    }

    private void RebuildControlPanel()
    {
        if (!string.IsNullOrWhiteSpace(hiddenAgentsPath))
        {
            RebuildControlPanelMinimal();
            return;
        }

        if (controlPanel == null || controlPanel.IsDisposed) return;

        // Remember position
        Point pos = controlPanel.Location;
        bool wasVisible = controlPanel.Visible;
        lastPanelRunning = IsRunning();

        controlPanel.SuspendLayout();
        controlPanel.Controls.Clear();

        bool running = IsRunning();
        bool hasEnv = IsEnvConfigured();

        int panelWidth = Math.Max(420, controlPanel.ClientSize.Width);
        int btnWidth = panelWidth - 60;
        int halfBtnWidth = (btnWidth - 10) / 2;

        int y = 20;

        // Header: Icon + Title + Version + Language toggle
        string iconPngPath = Path.Combine(botDir, "docs", "icon-rounded.png");
        if (File.Exists(iconPngPath))
        {
            var iconBox = new PictureBox()
            {
                Left = 25, Top = y, Width = 48, Height = 48,
                SizeMode = PictureBoxSizeMode.Zoom,
                BackColor = Color.Transparent
            };
            try { iconBox.Image = Image.FromFile(iconPngPath); } catch { }
            controlPanel.Controls.Add(iconBox);
        }

        var titleLabel = new Label()
        {
            Text = "Codex Discord Bot",
            Left = 82, Top = y,
            Width = 320, Height = 24,
            Font = UiFont(16f, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        controlPanel.Controls.Add(titleLabel);

        var modeSubLabel = new Label()
        {
            Text = L("Desktop control plane for Discord-linked workspaces", "Discord 연결 워크스페이스용 데스크톱 컨트롤 플레인"),
            Left = 82, Top = y + 26,
            Width = 420, Height = 16,
            Font = UiFont(8.8f),
            ForeColor = FgGray, BackColor = Color.Transparent
        };
        controlPanel.Controls.Add(modeSubLabel);

        string statusSummary = botStarting
            ? L("BOT STARTING", "봇 시작 중")
            : running
                ? L("BOT ONLINE", "봇 실행 중")
                : L("BOT OFFLINE", "봇 중지");
        string registrySummary = string.IsNullOrWhiteSpace(RegistryFetchedLabel())
            ? L("registry waiting", "레지스트리 대기")
            : RegistryFetchedLabel();

        var verSubLabel = new Label()
        {
            Text = currentVersion + "  |  " + registrySummary,
            Left = 82, Top = y + 44,
            Width = 420, Height = 16,
            Font = DataFont(8.4f, FontStyle.Regular),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        };
        controlPanel.Controls.Add(verSubLabel);

        var statusRail = new Panel()
        {
            Left = panelWidth - 330,
            Top = y + 8,
            Width = 190,
            Height = 34,
            BackColor = BgPanel
        };
        using (var path = RoundedRect(new Rectangle(0, 0, statusRail.Width, statusRail.Height), 6))
            statusRail.Region = new Region(path);

        var statusRailLabel = new Label()
        {
            Text = statusSummary,
            Left = 14,
            Top = 8,
            Width = 120,
            Height = 18,
            Font = UiFont(9f, FontStyle.Bold),
            ForeColor = running ? AccentGreen : (botStarting ? AccentAmber : FgGray),
            BackColor = Color.Transparent
        };
        statusRail.Controls.Add(statusRailLabel);

        var statusRailMeta = new Label()
        {
            Text = hasEnv ? L("local runtime bound", "로컬 런타임 연결됨") : L("setup required", "설정 필요"),
            Left = 14,
            Top = 18,
            Width = 150,
            Height = 12,
            Font = UiFont(7.8f),
            ForeColor = FgDimGray,
            BackColor = Color.Transparent
        };
        statusRail.Controls.Add(statusRailMeta);
        controlPanel.Controls.Add(statusRail);

        // Language toggle - top right
        var enBtn = new Label()
        {
            Text = "EN",
            Left = panelWidth - 110, Top = y + 6,
            Width = 32, Height = 22,
            TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font(FontFamily.GenericSansSerif, 9, !isKorean ? FontStyle.Bold : FontStyle.Regular),
            ForeColor = !isKorean ? Color.White : FgDimGray,
            BackColor = !isKorean ? AccentBlue : BgButton,
            Cursor = Cursors.Hand
        };
        var divLabel = new Label()
        {
            Text = "|",
            Left = panelWidth - 78, Top = y + 6,
            Width = 10, Height = 22,
            TextAlign = ContentAlignment.MiddleCenter,
            ForeColor = SepColor, BackColor = Color.Transparent
        };
        var krBtn = new Label()
        {
            Text = "KR",
            Left = panelWidth - 68, Top = y + 6,
            Width = 32, Height = 22,
            TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font(FontFamily.GenericSansSerif, 9, isKorean ? FontStyle.Bold : FontStyle.Regular),
            ForeColor = isKorean ? Color.White : FgDimGray,
            BackColor = isKorean ? AccentBlue : BgButton,
            Cursor = Cursors.Hand
        };
        enBtn.Click += (s, ev) => { SetLanguage(false); RebuildControlPanel(); };
        krBtn.Click += (s, ev) => { SetLanguage(true); RebuildControlPanel(); };
        controlPanel.Controls.Add(enBtn);
        controlPanel.Controls.Add(divLabel);
        controlPanel.Controls.Add(krBtn);

        y += 74;

        // Separator after header
        var headerSep = new Label() { Left = 25, Top = y, Width = btnWidth, Height = 1, BackColor = SepColor };
        controlPanel.Controls.Add(headerSep);
        y += 15;

        // Status indicator
        string statusText = !hasEnv ? L("Setup Required", "설정 필요") : botStarting ? L("Starting...", "시작 중...") : (running ? L("Running", "실행 중") : L("Stopped", "중지됨"));
        Color statusColor = !hasEnv ? Color.Orange : botStarting ? Color.Yellow : (running ? Color.LimeGreen : Color.Red);
        var statusPanel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = 50, BackColor = BgPanel };
        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, 50), 8))
            statusPanel.Region = new Region(path);
        var statusDot = new Label() { Left = 14, Top = 14, Width = 24, Height = 24, Text = "", BackColor = Color.Transparent };
        statusDot.Paint += (s, e) => {
            e.Graphics.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.AntiAlias;
            using (var brush = new SolidBrush(statusColor))
                e.Graphics.FillEllipse(brush, 2, 2, 18, 18);
        };
        statusPanel.Controls.Add(statusDot);
        var statusLabel = new Label() {
            Left = 42, Top = 15, Width = 320, Height = 24,
            Text = statusText,
            Font = new Font(FontFamily.GenericSansSerif, 12, FontStyle.Bold),
            ForeColor = FgWhite, BackColor = Color.Transparent
        };
        statusPanel.Controls.Add(statusLabel);
        controlPanel.Controls.Add(statusPanel);
        y += 62;
        y = AddControlPanelTabs(y, btnWidth);

        var usageRows = GetUsageRows(usageData);
        if (activeControlPanelTab == "overview" && usageRows.Count > 0)
        {
            int usageHeight = 90 + usageRows.Count * 52 + (usageLastFetched.HasValue ? 24 : 0);
            if (usageData.ContainsKey("planType")) usageHeight += 20;

            var usagePanel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = usageHeight, BackColor = BgPanel, Cursor = Cursors.Hand };
            using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, usageHeight), 8))
                usagePanel.Region = new Region(path);
            usagePanel.Click += OpenUsagePage;
            controlPanel.Controls.Add(usagePanel);

            int uy = 12;
            var usageTitle = new Label()
            {
                Text = L("Codex Usage", "Codex 사용량"),
                Left = 14, Top = uy, Width = 220, Height = 18,
                Font = new Font(FontFamily.GenericSansSerif, 10, FontStyle.Bold),
                ForeColor = FgWhite, BackColor = Color.Transparent
            };
            usageTitle.Click += OpenUsagePage;
            usagePanel.Controls.Add(usageTitle);

            var refreshBtn = MakeDarkButton(L("Refresh", "새로고침"), btnWidth - 94, 10, 80, 28, BgButton, FgWhite);
            refreshBtn.Click += (s, ev) => { RefreshUsageAsync(true); };
            usagePanel.Controls.Add(refreshBtn);
            uy += 26;

            if (usageData.ContainsKey("planType"))
            {
                var planLabel = new Label()
                {
                    Text = L("Plan", "플랜") + ": " + Convert.ToString(usageData["planType"]),
                    Left = 14, Top = uy, Width = btnWidth - 28, Height = 16,
                    Font = new Font(FontFamily.GenericSansSerif, 8.5f),
                    ForeColor = FgDimGray, BackColor = Color.Transparent
                };
                planLabel.Click += OpenUsagePage;
                usagePanel.Controls.Add(planLabel);
                uy += 20;
            }

            string previousTitle = null;
            foreach (var row in usageRows)
            {
                string bucketTitle = row["bucketTitle"] == null ? null : Convert.ToString(row["bucketTitle"]);
                var window = row["window"] as Dictionary<string, object>;
                if (window == null) continue;

                if (!string.IsNullOrWhiteSpace(bucketTitle) && bucketTitle != previousTitle)
                {
                    var bucketLabel = new Label()
                    {
                        Text = bucketTitle,
                        Left = 14, Top = uy, Width = btnWidth - 28, Height = 16,
                        Font = new Font(FontFamily.GenericSansSerif, 8.5f, FontStyle.Bold),
                        ForeColor = FgGray, BackColor = Color.Transparent
                    };
                    bucketLabel.Click += OpenUsagePage;
                    usagePanel.Controls.Add(bucketLabel);
                    uy += 18;
                    previousTitle = bucketTitle;
                }

                int percentLeft = UsagePercentLeft(window);
                var nameLabel = new Label()
                {
                    Text = UsageLabel(window),
                    Left = 14, Top = uy, Width = 200, Height = 18,
                    Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                    ForeColor = FgGray, BackColor = Color.Transparent
                };
                nameLabel.Click += OpenUsagePage;
                usagePanel.Controls.Add(nameLabel);

                var pctLabel = new Label()
                {
                    Text = percentLeft + "% " + L("left", "남음"),
                    Left = btnWidth - 130, Top = uy, Width = 116, Height = 18,
                    TextAlign = ContentAlignment.MiddleRight,
                    Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                    ForeColor = UsageBarColor(percentLeft), BackColor = Color.Transparent
                };
                pctLabel.Click += OpenUsagePage;
                usagePanel.Controls.Add(pctLabel);
                uy += 22;

                var barBg = new Panel()
                {
                    Left = 14, Top = uy, Width = btnWidth - 28, Height = 10,
                    BackColor = Color.FromArgb(56, 56, 56)
                };
                barBg.Click += OpenUsagePage;
                usagePanel.Controls.Add(barBg);

                int fillWidth = (int)Math.Round((btnWidth - 28) * (percentLeft / 100.0));
                if (fillWidth > 0)
                {
                    var barFill = new Panel()
                    {
                        Left = 14, Top = uy, Width = fillWidth, Height = 10,
                        BackColor = UsageBarColor(percentLeft)
                    };
                    barFill.Click += OpenUsagePage;
                    usagePanel.Controls.Add(barFill);
                    barFill.BringToFront();
                }
                uy += 14;

                string resetText = UsageResetText(window);
                if (!string.IsNullOrWhiteSpace(resetText))
                {
                    var resetLabel = new Label()
                    {
                        Text = resetText,
                        Left = 14, Top = uy, Width = btnWidth - 28, Height = 14,
                        Font = new Font(FontFamily.GenericSansSerif, 8),
                        ForeColor = FgDimGray, BackColor = Color.Transparent
                    };
                    resetLabel.Click += OpenUsagePage;
                    usagePanel.Controls.Add(resetLabel);
                    uy += 18;
                }
                else
                {
                    uy += 6;
                }
            }

            string fetchedText = FetchedLabel();
            if (!string.IsNullOrWhiteSpace(fetchedText))
            {
                var fetchedLabel = new Label()
                {
                    Text = fetchedText,
                    Left = 14, Top = uy, Width = btnWidth - 28, Height = 14,
                    TextAlign = ContentAlignment.MiddleRight,
                    Font = new Font(FontFamily.GenericSansSerif, 8),
                    ForeColor = FgDimGray, BackColor = Color.Transparent
                };
                fetchedLabel.Click += OpenUsagePage;
                usagePanel.Controls.Add(fetchedLabel);
            }

            y += usageHeight + 12;
        }
        else if (activeControlPanelTab == "overview" && hasEnv)
        {
            var loadUsageBtn = MakeDarkButton(L("Load Usage Info", "사용량 정보 불러오기"), 25, y, btnWidth, 42, BgButton, FgWhite);
            loadUsageBtn.Click += (s, ev) => { RefreshUsageAsync(true); };
            controlPanel.Controls.Add(loadUsageBtn);
            y += 54;
        }

        if (hasEnv && (activeControlPanelTab == "connect" || activeControlPanelTab == "channels"))
        {
            if (activeControlPanelTab == "channels")
            {
                var registryRefreshLink = new LinkLabel()
                {
                    Text = L("Reload", "새로고침"),
                    Left = 25, Top = y + 4, Width = 80, Height = 18,
                    LinkColor = FgGray,
                    ActiveLinkColor = AccentBlue,
                    VisitedLinkColor = FgGray,
                    Font = UiFont(8.8f),
                    BackColor = Color.Transparent
                };
                registryRefreshLink.Click += (s, ev) => { RefreshRegistrySnapshotAsync(true); };
                controlPanel.Controls.Add(registryRefreshLink);
                y += 26;
            }
            else
            {
            var registryHeader = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = 36, BackColor = Color.Transparent };
            var registryTitle = new Label()
            {
                Text = activeControlPanelTab == "connect"
                    ? L("Connect a channel", "채널 연결")
                    : L("Manage connected channels", "연결된 채널 관리"),
                Left = 0, Top = 8, Width = 220, Height = 18,
                Font = new Font(FontFamily.GenericSansSerif, 10.5f, FontStyle.Bold),
                ForeColor = FgWhite, BackColor = Color.Transparent
            };
            registryHeader.Controls.Add(registryTitle);

            var onboardingGuideBtn = MakeDarkButton(L("Guide", "가이드"), btnWidth - 186, 2, 86, 30, BgButton, FgWhite);
            onboardingGuideBtn.Click += OpenOnboardingGuide;
            registryHeader.Controls.Add(onboardingGuideBtn);

            var registryRefreshBtn = MakeDarkButton(L("Reload", "새로고침"), btnWidth - 90, 2, 90, 30, BgButton, FgWhite);
            registryRefreshBtn.Click += (s, ev) => { RefreshRegistrySnapshotAsync(true); };
            registryHeader.Controls.Add(registryRefreshBtn);
            controlPanel.Controls.Add(registryHeader);
            y += 40;
            }

            if (activeControlPanelTab == "connect")
            {
                y = AddWorkspaceConnectPanel(y, btnWidth);
            }
            else if (false && registrySnapshot != null)
            {
                var summary = ToDictionary(registrySnapshot.ContainsKey("summary") ? registrySnapshot["summary"] : null);
                int totalRegistrations = 0;
                int warningCount = 0;
                int supportedCount = 0;
                int genericCount = 0;
                int guidedCount = 0;
                int nativeControlPlaneCount = 0;
                int.TryParse(ReadString(summary, "totalRegistrations"), out totalRegistrations);
                int.TryParse(ReadString(summary, "warningCount"), out warningCount);
                int.TryParse(ReadString(summary, "supportedAgentCount"), out supportedCount);
                int.TryParse(ReadString(summary, "genericCount"), out genericCount);
                int.TryParse(ReadString(summary, "guidedCount"), out guidedCount);
                int.TryParse(ReadString(summary, "nativeControlPlaneCount"), out nativeControlPlaneCount);

                var summaryPanel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = 130, BackColor = BgPanel };
                using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, 130), 8))
                    summaryPanel.Region = new Region(path);

                var summaryTitle = new Label()
                {
                    Text = "Connected channels and workspace fit",
                    Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
                    Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                    ForeColor = FgWhite, BackColor = Color.Transparent
                };
                summaryPanel.Controls.Add(summaryTitle);

                var summaryBody = new Label()
                {
                    Text = totalRegistrations + " registered channel(s) | " + warningCount + " need attention | " + supportedCount + " extra modes available",
                    Left = 14, Top = 34, Width = btnWidth - 28, Height = 16,
                    Font = new Font(FontFamily.GenericSansSerif, 8.5f),
                    ForeColor = FgGray, BackColor = Color.Transparent
                };
                summaryPanel.Controls.Add(summaryBody);

                var readinessBody = new Label()
                {
                    Text = "Generic " + genericCount + " | Guided " + guidedCount + " | Native " + nativeControlPlaneCount,
                    Left = 14, Top = 52, Width = btnWidth - 28, Height = 16,
                    Font = new Font(FontFamily.GenericSansSerif, 8.5f),
                    ForeColor = FgGray, BackColor = Color.Transparent
                };
                summaryPanel.Controls.Add(readinessBody);

                var summaryMeta = new Label()
                {
                    Text = string.IsNullOrWhiteSpace(RegistryFetchedLabel()) ? "Runtime signals are detected from each registered project path." : RegistryFetchedLabel(),
                    Left = 14, Top = 70, Width = btnWidth - 28, Height = 14,
                    Font = new Font(FontFamily.GenericSansSerif, 8),
                    ForeColor = FgDimGray, BackColor = Color.Transparent
                };
                summaryPanel.Controls.Add(summaryMeta);

                var summaryLegend = new Label()
                {
                    Text = WorkspaceModeLegend(),
                    Left = 14, Top = 84, Width = btnWidth - 28, Height = 20,
                    Font = new Font(FontFamily.GenericSansSerif, 7.9f),
                    ForeColor = FgDimGray, BackColor = Color.Transparent
                };
                summaryPanel.Controls.Add(summaryLegend);

                var summaryGuide = new Label()
                {
                    Text = WorkspaceModeHelp(),
                    Left = 14, Top = 104, Width = btnWidth - 28, Height = 24,
                    Font = new Font(FontFamily.GenericSansSerif, 7.9f),
                    ForeColor = FgDimGray, BackColor = Color.Transparent
                };
                summaryPanel.Controls.Add(summaryGuide);
                controlPanel.Controls.Add(summaryPanel);
                y += 140;

                var supportedAgents = ToObjectArray(registrySnapshot.ContainsKey("supportedAgents") ? registrySnapshot["supportedAgents"] : null);
                int catalogHeight = 42 + (supportedAgents.Length * 32);
                var supportedPanel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = catalogHeight, BackColor = BgPanel };
                using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, catalogHeight), 8))
                    supportedPanel.Region = new Region(path);

                var catalogTitle = new Label()
                {
                    Text = "Specialized channel modes",
                    Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
                    Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                    ForeColor = FgWhite, BackColor = Color.Transparent
                };
                supportedPanel.Controls.Add(catalogTitle);

                int sy = 34;
                foreach (object agentObj in supportedAgents)
                {
                    var agent = ToDictionary(agentObj);
                    if (agent == null) continue;
                    var agentLabel = new Label()
                    {
                        Text = ReadString(agent, "type") + " | " + ReadString(agent, "entrypointHint"),
                        Left = 14, Top = sy, Width = btnWidth - 28, Height = 18,
                        Font = new Font(FontFamily.GenericSansSerif, 8.2f),
                        ForeColor = FgGray, BackColor = Color.Transparent
                    };
                    supportedPanel.Controls.Add(agentLabel);
                    sy += 30;
                }
                controlPanel.Controls.Add(supportedPanel);
                y += catalogHeight + 10;

                var registrations = ToObjectArray(registrySnapshot.ContainsKey("registrations") ? registrySnapshot["registrations"] : null);
                if (registrations.Length == 0)
                {
                    var emptyPanel = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = 118, BackColor = BgPanel };
                    using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, 118), 8))
                        emptyPanel.Region = new Region(path);
                    var emptyTitle = new Label()
                    {
                        Text = "No registered workspaces yet",
                        Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
                        Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                        ForeColor = FgWhite, BackColor = Color.Transparent
                    };
                    emptyPanel.Controls.Add(emptyTitle);
                    var emptyLabel = new Label()
                    {
                        Text = WorkspaceRegistryIntro(),
                        Left = 14, Top = 34, Width = btnWidth - 28, Height = 34,
                        Font = new Font(FontFamily.GenericSansSerif, 8.5f),
                        ForeColor = FgGray, BackColor = Color.Transparent
                    };
                    emptyPanel.Controls.Add(emptyLabel);
                    var emptyNextLabel = new Label()
                    {
                        Text = WorkspaceRegistryQuickStart(),
                        Left = 14, Top = 72, Width = btnWidth - 28, Height = 28,
                        Font = new Font(FontFamily.GenericSansSerif, 8.1f),
                        ForeColor = FgDimGray, BackColor = Color.Transparent
                    };
                    emptyPanel.Controls.Add(emptyNextLabel);
                    controlPanel.Controls.Add(emptyPanel);
                    y += 128;
                }
                else
                {
                    var orderedRegistrations = new List<Dictionary<string, object>>();
                    int warningRegistrations = 0;
                    foreach (object registrationObj in registrations)
                    {
                        var registration = ToDictionary(registrationObj);
                        if (registration == null) continue;
                        orderedRegistrations.Add(registration);
                        if (string.Equals(ReadString(registration, "health"), "warning", StringComparison.OrdinalIgnoreCase))
                            warningRegistrations++;
                    }

                    orderedRegistrations.Sort((left, right) =>
                    {
                        bool leftWarning = string.Equals(ReadString(left, "health"), "warning", StringComparison.OrdinalIgnoreCase);
                        bool rightWarning = string.Equals(ReadString(right, "health"), "warning", StringComparison.OrdinalIgnoreCase);
                        if (leftWarning != rightWarning)
                            return leftWarning ? -1 : 1;

                        string leftMode = ReadString(ToDictionary(left.ContainsKey("modeAlignment") ? left["modeAlignment"] : null), "state");
                        string rightMode = ReadString(ToDictionary(right.ContainsKey("modeAlignment") ? right["modeAlignment"] : null), "state");
                        int leftRank = leftMode == "mismatch" ? 0 : leftMode == "optional-upgrade" ? 1 : 2;
                        int rightRank = rightMode == "mismatch" ? 0 : rightMode == "optional-upgrade" ? 1 : 2;
                        if (leftRank != rightRank)
                            return leftRank.CompareTo(rightRank);

                        return string.Compare(
                            ReadString(left, "channelId"),
                            ReadString(right, "channelId"),
                            StringComparison.OrdinalIgnoreCase
                        );
                    });

                    if (warningRegistrations > 0)
                    {
                        var warningSection = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = 68, BackColor = BgPanel };
                        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, 68), 8))
                            warningSection.Region = new Region(path);

                        var warningSectionTitle = new Label()
                        {
                            Text = "Fix these channels first",
                            Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
                            Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                            ForeColor = Color.FromArgb(255, 186, 73), BackColor = Color.Transparent
                        };
                        warningSection.Controls.Add(warningSectionTitle);

                        var warningSectionBody = new Label()
                        {
                            Text = warningRegistrations == 1
                                ? "One registered channel needs a mode or thread reset decision before it will feel low-confusion."
                                : warningRegistrations + " registered channels need a mode or thread reset decision before they will feel low-confusion.",
                            Left = 14, Top = 34, Width = btnWidth - 28, Height = 22,
                            Font = new Font(FontFamily.GenericSansSerif, 8.4f),
                            ForeColor = FgGray, BackColor = Color.Transparent
                        };
                        warningSection.Controls.Add(warningSectionBody);

                        controlPanel.Controls.Add(warningSection);
                        y += 78;
                    }

                    int renderedIndex = 0;
                    foreach (var registration in orderedRegistrations)
                    {
                        var warnings = ToObjectArray(registration.ContainsKey("warnings") ? registration["warnings"] : null);
                        var readiness = ToDictionary(registration.ContainsKey("readiness") ? registration["readiness"] : null);
                        var assignedMode = ToDictionary(registration.ContainsKey("assignedMode") ? registration["assignedMode"] : null);
                        var selectedAgent = ToDictionary(registration.ContainsKey("selectedAgent") ? registration["selectedAgent"] : null);
                        var bestMatch = ToDictionary(registration.ContainsKey("bestMatch") ? registration["bestMatch"] : null);
                        var bestFit = ToDictionary(registration.ContainsKey("bestFit") ? registration["bestFit"] : null);
                        var modeAlignment = ToDictionary(registration.ContainsKey("modeAlignment") ? registration["modeAlignment"] : null);
                        var recommendedAction = ToDictionary(registration.ContainsKey("recommendedAction") ? registration["recommendedAction"] : null);
                        string nextAction = ReadString(registration, "nextAction");

                        string channelId = ReadString(registration, "channelId");
                        string projectPath = ReadString(registration, "projectPath");
                        string selectedAgentType = ReadString(registration, "selectedAgentType");
                        string health = ReadString(registration, "health");
                        string readinessLevel = readiness == null ? "" : ReadString(readiness, "level");
                        string readinessTitle = readiness == null ? "" : ReadString(readiness, "title");
                        string readinessSummary = readiness == null ? "" : ReadString(readiness, "summary");
                        string readinessSignalsSummary = readiness == null ? "" : ReadString(readiness, "signalsSummary");
                        string bestMatchType = bestMatch == null ? "" : ReadString(bestMatch, "type");
                        string assignedModeTitle = assignedMode == null ? FriendlyAgentMode(selectedAgentType) : ReadString(assignedMode, "title");
                        string bestFitTitle = bestFit == null
                            ? (!string.IsNullOrWhiteSpace(bestMatchType)
                                ? bestMatchType
                                : (readinessLevel == "native-control-plane" ? "Specialized runtime signals detected" : "Generic workspace fit"))
                            : ReadString(bestFit, "title");
                        string bestFitSummary = bestFit == null ? "" : ReadString(bestFit, "summary");
                        string recommendedActionType = recommendedAction == null ? "" : ReadString(recommendedAction, "type");
                        string recommendedActionSummary = recommendedAction == null ? "" : ReadString(recommendedAction, "summary");
                        string recommendedActionAgentType = recommendedAction == null ? "" : ReadString(recommendedAction, "agentType");
                        string recommendedActionCommand = recommendedAction == null ? "" : ReadString(recommendedAction, "discordCommand");
                        string starterPrompt = ReadString(registration, "starterPrompt");
                        string operatorStatusPill = BuildOperatorStatusPill(recommendedActionType);
                        string operatorStatusTitle = BuildOperatorStatusTitle(
                            selectedAgentType,
                            readinessLevel,
                            recommendedActionType,
                            recommendedActionAgentType
                        );
                        string operatorStatusSummary = BuildOperatorStatusSummary(
                            selectedAgentType,
                            readinessLevel,
                            recommendedActionType,
                            nextAction
                        );
                        string alignmentState = modeAlignment == null ? "" : ReadString(modeAlignment, "state");
                        string alignmentTitle = modeAlignment == null
                            ? BuildModeAlignmentTitle(selectedAgentType, bestMatchType, recommendedActionType)
                            : ReadString(modeAlignment, "title");
                        string readinessLabelText = FriendlyReadinessLabel(readinessLevel);
                        string sessionId = ReadString(registration, "sessionId");
                        string runtimeRoot = ReadString(selectedAgent, "runtimeRoot");
                        if (string.IsNullOrWhiteSpace(runtimeRoot))
                            runtimeRoot = ReadString(bestMatch, "runtimeRoot");
                        string entrypointHint = ReadString(selectedAgent, "entrypointHint");
                        string discordTargetSummary = ReadString(registration, "discordTargetSummary");
                        if (string.IsNullOrWhiteSpace(discordTargetSummary))
                            discordTargetSummary = BuildDiscordTargetSummary(readinessLevel, entrypointHint, selectedAgentType, recommendedActionType);
                        string runtimeContractSummary = ReadString(registration, "runtimeContractSummary");
                        if (string.IsNullOrWhiteSpace(runtimeContractSummary))
                            runtimeContractSummary = BuildRuntimeContractSummary(readinessLevel, runtimeRoot);
                        string workspaceUseCases = BuildWorkspaceUseCases(readinessLevel);
                        string sessionStatus = ReadString(registration, "status");
                        string sessionSummaryText = BuildStoredSessionSummary(
                            sessionId,
                            sessionStatus,
                            ReadString(registration, "lastActivity")
                        );
                        string sessionHelpText = BuildStoredSessionHelp(sessionId, sessionStatus, recommendedActionType);
                        string starterPromptReason = ReadString(registration, "starterPromptReason");
                        string operatorActionCallout = BuildOperatorActionCallout(
                            selectedAgentType,
                            recommendedActionType,
                            recommendedActionAgentType,
                            nextAction
                        );
                        int cardHeight = warnings.Length > 0
                            ? (!string.IsNullOrWhiteSpace(recommendedActionCommand) ? 850 : 826)
                            : 742;

                        if (warningRegistrations > 0 && renderedIndex == warningRegistrations)
                        {
                            var readySection = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = 68, BackColor = BgPanel };
                            using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, 68), 8))
                                readySection.Region = new Region(path);

                            var readySectionTitle = new Label()
                            {
                                Text = "Ready-now channels",
                                Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
                                Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                                ForeColor = Color.FromArgb(115, 215, 140), BackColor = Color.Transparent
                            };
                            readySection.Controls.Add(readySectionTitle);

                            var readySectionBody = new Label()
                            {
                                Text = "These channels already match their workspace fit closely enough that operators can keep using them as-is.",
                                Left = 14, Top = 34, Width = btnWidth - 28, Height = 22,
                                Font = new Font(FontFamily.GenericSansSerif, 8.4f),
                                ForeColor = FgGray, BackColor = Color.Transparent
                            };
                            readySection.Controls.Add(readySectionBody);

                            controlPanel.Controls.Add(readySection);
                            y += 78;
                        }

                        var card = new Panel() { Left = 25, Top = y, Width = btnWidth, Height = cardHeight, BackColor = BgPanel };
                        using (var path = RoundedRect(new Rectangle(0, 0, btnWidth, cardHeight), 8))
                            card.Region = new Region(path);
                        Color alignmentColor = alignmentState == "mismatch"
                            ? Color.FromArgb(255, 186, 73)
                            : alignmentState == "optional-upgrade"
                                ? Color.FromArgb(255, 214, 102)
                                : Color.FromArgb(115, 215, 140);
                        string alignmentPill = alignmentState == "mismatch"
                            ? "Needs attention"
                            : alignmentState == "optional-upgrade"
                                ? "Optional upgrade"
                                : "Aligned";

                        var cardTitle = new Label()
                        {
                            Text = "<#" + channelId + ">",
                            Left = 14, Top = 12, Width = btnWidth - 28, Height = 18,
                            Font = new Font(FontFamily.GenericSansSerif, 9.5f, FontStyle.Bold),
                            ForeColor = health == "warning" ? Color.FromArgb(255, 186, 73) : FgWhite,
                            BackColor = Color.Transparent
                        };
                        card.Controls.Add(cardTitle);

                        var pathLabel = new Label()
                        {
                            Text = projectPath,
                            Left = 14, Top = 34, Width = btnWidth - 28, Height = 32,
                            Font = new Font(FontFamily.GenericSansSerif, 8.2f),
                            ForeColor = FgGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(pathLabel);

                        var alignmentBadge = new Label()
                        {
                            Text = operatorStatusPill,
                            Left = 14, Top = 72, Width = 180, Height = 18,
                            Font = new Font(FontFamily.GenericSansSerif, 7.8f, FontStyle.Bold),
                            ForeColor = alignmentColor,
                            BackColor = Color.Transparent
                        };
                        card.Controls.Add(alignmentBadge);

                        var alignmentLabel = new Label()
                        {
                            Text = operatorStatusTitle,
                            Left = 14, Top = 92, Width = btnWidth - 28, Height = 18,
                            Font = new Font(FontFamily.GenericSansSerif, 8.5f, FontStyle.Bold),
                            ForeColor = alignmentColor,
                            BackColor = Color.Transparent
                        };
                        card.Controls.Add(alignmentLabel);

                        var alignmentSummaryLabel = new Label()
                        {
                            Text = operatorStatusSummary,
                            Left = 14, Top = 112, Width = btnWidth - 28, Height = 34,
                            Font = new Font(FontFamily.GenericSansSerif, 8f),
                            ForeColor = FgDimGray,
                            BackColor = Color.Transparent
                        };
                        card.Controls.Add(alignmentSummaryLabel);

                        var modeLabel = new Label()
                        {
                            Text = "Assigned mode: " + assignedModeTitle,
                            Left = 14, Top = 150, Width = btnWidth - 28, Height = 16,
                            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
                            ForeColor = Color.FromArgb(185, 215, 255),
                            BackColor = Color.Transparent
                        };
                        card.Controls.Add(modeLabel);

                        var bestFitLabel = new Label()
                        {
                            Text = "Mode fit: " + alignmentTitle,
                            Left = 14, Top = 168, Width = btnWidth - 28, Height = 16,
                            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
                            ForeColor = Color.FromArgb(125, 185, 255),
                            BackColor = Color.Transparent
                        };
                        card.Controls.Add(bestFitLabel);

                        var readinessLabel = new Label()
                        {
                            Text = "Project readiness: " + readinessLabelText,
                            Left = 14, Top = 186, Width = btnWidth - 28, Height = 16,
                            Font = new Font(FontFamily.GenericSansSerif, 8.4f, FontStyle.Bold),
                            ForeColor = readinessLevel == "native-control-plane"
                                ? Color.FromArgb(115, 215, 140)
                                : readinessLevel == "guided"
                                    ? Color.FromArgb(255, 214, 102)
                                    : Color.FromArgb(125, 185, 255),
                            BackColor = Color.Transparent
                        };
                        card.Controls.Add(readinessLabel);

                        var readinessSummaryLabel = new Label()
                        {
                            Text = readinessTitle + ". " + readinessSummary,
                            Left = 14, Top = 206, Width = btnWidth - 28, Height = 40,
                            Font = new Font(FontFamily.GenericSansSerif, 8.1f),
                            ForeColor = FgGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(readinessSummaryLabel);

                        var readinessSignalsLabel = new Label()
                        {
                            Text = string.IsNullOrWhiteSpace(readinessSignalsSummary)
                                ? ""
                                : readinessSignalsSummary,
                            Left = 14, Top = 246, Width = btnWidth - 28, Height = 34,
                            Font = new Font(FontFamily.GenericSansSerif, 7.9f),
                            ForeColor = FgDimGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(readinessSignalsLabel);

                        var recommendedModeTitleLabel = new Label()
                        {
                            Text = BuildRecommendedModeTitle(selectedAgentType, recommendedActionType, recommendedActionAgentType),
                            Left = 14, Top = 286, Width = btnWidth - 28, Height = 16,
                            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
                            ForeColor = Color.FromArgb(255, 214, 102),
                            BackColor = Color.Transparent
                        };
                        card.Controls.Add(recommendedModeTitleLabel);

                        var recommendedModeBodyLabel = new Label()
                        {
                            Text = BuildSuggestedModeHelpText(selectedAgentType, recommendedActionType, recommendedActionAgentType),
                            Left = 14, Top = 304, Width = btnWidth - 28, Height = 34,
                            Font = new Font(FontFamily.GenericSansSerif, 8.1f),
                            ForeColor = FgGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(recommendedModeBodyLabel);

                        var discordTargetTitleLabel = new Label()
                        {
                            Text = "Discord target now",
                            Left = 14, Top = 342, Width = btnWidth - 28, Height = 16,
                            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
                            ForeColor = Color.FromArgb(185, 215, 255),
                            BackColor = Color.Transparent
                        };
                        card.Controls.Add(discordTargetTitleLabel);

                        var discordTargetBodyLabel = new Label()
                        {
                            Text = discordTargetSummary,
                            Left = 14, Top = 360, Width = btnWidth - 28, Height = 32,
                            Font = new Font(FontFamily.GenericSansSerif, 8.1f),
                            ForeColor = FgGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(discordTargetBodyLabel);

                        var runtimeContractTitleLabel = new Label()
                        {
                            Text = "Best for right now",
                            Left = 14, Top = 394, Width = btnWidth - 28, Height = 16,
                            Font = new Font(FontFamily.GenericSansSerif, 8.2f, FontStyle.Bold),
                            ForeColor = Color.FromArgb(185, 215, 255),
                            BackColor = Color.Transparent
                        };
                        card.Controls.Add(runtimeContractTitleLabel);

                        var runtimeContractBodyLabel = new Label()
                        {
                            Text = workspaceUseCases,
                            Left = 14, Top = 412, Width = btnWidth - 28, Height = 32,
                            Font = new Font(FontFamily.GenericSansSerif, 8.1f),
                            ForeColor = FgGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(runtimeContractBodyLabel);

                        var runtimeDetailLabel = new Label()
                        {
                            Text = runtimeContractSummary,
                            Left = 14, Top = 446, Width = btnWidth - 28, Height = 24,
                            Font = new Font(FontFamily.GenericSansSerif, 7.8f),
                            ForeColor = FgDimGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(runtimeDetailLabel);

                        var sessionLabel = new Label()
                        {
                            Text = sessionSummaryText,
                            Left = 14, Top = 474, Width = btnWidth - 28, Height = 30,
                            Font = new Font(FontFamily.GenericSansSerif, 8.2f),
                            ForeColor = FgGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(sessionLabel);

                        var sessionHelpLabel = new Label()
                        {
                            Text = sessionHelpText,
                            Left = 14, Top = 506, Width = btnWidth - 28, Height = 28,
                            Font = new Font(FontFamily.GenericSansSerif, 7.9f),
                            ForeColor = FgDimGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(sessionHelpLabel);

                        var starterPromptLabel = new Label()
                        {
                            Text = string.IsNullOrWhiteSpace(starterPrompt)
                                ? ""
                                : "Starter Discord message: " + starterPrompt,
                            Left = 14, Top = 540, Width = btnWidth - 160, Height = 18,
                            Font = new Font(FontFamily.GenericSansSerif, 8.1f, FontStyle.Bold),
                            ForeColor = Color.FromArgb(185, 215, 255), BackColor = Color.Transparent
                        };
                        card.Controls.Add(starterPromptLabel);

                        var starterReasonLabel = new Label()
                        {
                            Text = string.IsNullOrWhiteSpace(starterPrompt)
                                ? ""
                                : string.IsNullOrWhiteSpace(starterPromptReason)
                                    ? "Why this message: safe first step for this workspace."
                                    : "Why this message: " + starterPromptReason,
                            Left = 14, Top = 560, Width = btnWidth - 28, Height = 28,
                            Font = new Font(FontFamily.GenericSansSerif, 7.9f),
                            ForeColor = FgDimGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(starterReasonLabel);

                        if (!string.IsNullOrWhiteSpace(starterPrompt))
                        {
                            var copyStarterPromptBtn = MakeDarkButton("Copy First Msg", btnWidth - 136, 536, 122, 26, BgButton, FgWhite);
                            copyStarterPromptBtn.Click += (s, ev) => {
                                try
                                {
                                    Clipboard.SetText(starterPrompt);
                                }
                                catch { }
                            };
                            card.Controls.Add(copyStarterPromptBtn);
                        }

                        int warningTop = 590;
                        if (warnings.Length > 0)
                        {
                            string warningText = Convert.ToString(warnings[0]);
                            if (!string.IsNullOrWhiteSpace(recommendedActionSummary))
                                warningText += " " + recommendedActionSummary;

                            var warningLabel = new Label()
                            {
                                Text = "Needs attention: " + warningText,
                                Left = 14, Top = 590, Width = btnWidth - 28, Height = 40,
                                Font = new Font(FontFamily.GenericSansSerif, 8.2f),
                                ForeColor = Color.FromArgb(255, 186, 73), BackColor = Color.Transparent
                            };
                            card.Controls.Add(warningLabel);
                            warningTop = 632;

                            var actionCalloutLabel = new Label()
                            {
                                Text = operatorActionCallout,
                                Left = 14, Top = 672, Width = btnWidth - 28, Height = 28,
                                Font = new Font(FontFamily.GenericSansSerif, 8.1f, FontStyle.Bold),
                                ForeColor = Color.FromArgb(255, 214, 102), BackColor = Color.Transparent
                            };
                            card.Controls.Add(actionCalloutLabel);
                            warningTop = 706;

                            if (!string.IsNullOrWhiteSpace(recommendedActionCommand))
                            {
                                var fixCommandLabel = new Label()
                                {
                                    Text = "Discord fix: " + recommendedActionCommand,
                                    Left = 14, Top = 706, Width = btnWidth - 28, Height = 18,
                                    Font = new Font(FontFamily.GenericSansSerif, 8.1f, FontStyle.Bold),
                                    ForeColor = Color.FromArgb(255, 214, 102), BackColor = Color.Transparent
                                };
                                fixCommandLabel.Width = btnWidth - 160;
                                card.Controls.Add(fixCommandLabel);

                                var copyFixBtn = MakeDarkButton("Copy Fix Cmd", btnWidth - 136, 702, 122, 26, BgButton, FgWhite);
                                copyFixBtn.Click += (s, ev) => {
                                    try
                                    {
                                        Clipboard.SetText(recommendedActionCommand);
                                    }
                                    catch { }
                                };
                                card.Controls.Add(copyFixBtn);

                                var applySuggestedBtn = MakeDarkButton(
                                    BuildSuggestedModeButtonLabel(recommendedActionType, recommendedActionAgentType),
                                    14,
                                    730,
                                    170,
                                    30,
                                    AccentBlue,
                                    Color.White
                                );
                                applySuggestedBtn.Click += (s, ev) => {
                                    var confirmMessage = IsSessionCurrentlyActive(sessionStatus)
                                        ? "Apply the suggested channel mode now?\n\nThe current running task will keep going, but the saved resume thread will be cleared for the next Discord turn."
                                        : "Apply the suggested channel mode now?\n\nThis updates the assigned mode and clears the saved resume thread for the next Discord turn.";
                                    var confirm = MessageBox.Show(
                                        confirmMessage,
                                        "Confirm Suggested Mode",
                                        MessageBoxButtons.YesNo,
                                        MessageBoxIcon.Question
                                    );
                                    if (confirm == DialogResult.Yes && RunSuggestedModeAction(channelId, recommendedActionType, recommendedActionAgentType))
                                        RebuildControlPanel();
                                };
                                card.Controls.Add(applySuggestedBtn);
                                warningTop = 768;
                            }
                        }

                        var openBtn = MakeDarkButton("Open Project", 14, warningTop, 118, 32, BgButton, FgWhite);
                        openBtn.Click += (s, ev) => { try { Process.Start("explorer.exe", QuoteArg(projectPath)); } catch { } };
                        card.Controls.Add(openBtn);

                        var resetBtn = MakeDarkButton(ResetNextSessionLabel(), 142, warningTop, 118, 32, BtnRestart, Color.FromArgb(220, 180, 90));
                        resetBtn.Click += (s, ev) => {
                            var confirm = MessageBox.Show(
                                BuildResetNextSessionPrompt(IsSessionCurrentlyActive(sessionStatus)),
                                ResetNextSessionLabel(),
                                MessageBoxButtons.YesNo,
                                MessageBoxIcon.Question
                            );
                            if (confirm == DialogResult.Yes && RunRegistryAction("clear-session", "--channel-id", channelId))
                                RebuildControlPanel();
                        };
                        card.Controls.Add(resetBtn);

                        var removeBtn = MakeDarkButton("Remove", 270, warningTop, 90, 32, BtnStop, Color.FromArgb(230, 120, 120));
                        removeBtn.Click += (s, ev) => {
                            var confirm = MessageBox.Show(
                                BuildRemoveChannelPrompt(),
                                RemoveChannelLabel(),
                                MessageBoxButtons.YesNo,
                                MessageBoxIcon.Warning
                            );
                            if (confirm == DialogResult.Yes && RunRegistryAction("remove-registration", "--channel-id", channelId))
                                RebuildControlPanel();
                        };
                        card.Controls.Add(removeBtn);
                        removeBtn.Text = RemoveChannelLabel();

                        var autoCheckLocal = new CheckBox()
                        {
                            Text = "Auto-approve",
                            Left = 370, Top = warningTop + 6, Width = 100, Height = 20,
                            Font = new Font(FontFamily.GenericSansSerif, 8.2f),
                            ForeColor = FgWhite, BackColor = Color.Transparent,
                            Checked = ReadBool(registration, "autoApprove")
                        };
                        autoCheckLocal.CheckedChanged += (s, ev) => {
                            RunRegistryAction("set-auto-approve", "--channel-id", channelId, "--value", autoCheckLocal.Checked ? "1" : "0");
                        };
                        card.Controls.Add(autoCheckLocal);

                        var agentCombo = new ComboBox()
                        {
                            Left = 14, Top = warningTop + 42, Width = 170, Height = 24,
                            DropDownStyle = ComboBoxStyle.DropDownList,
                            BackColor = Color.FromArgb(45, 45, 45),
                            ForeColor = Color.White,
                        };
                        foreach (var choice in BuildModeChoices())
                            agentCombo.Items.Add(choice);
                        for (int i = 0; i < agentCombo.Items.Count; i++)
                        {
                            var choice = agentCombo.Items[i] as ModeChoice;
                            if (choice != null && string.Equals(choice.Value ?? "", selectedAgentType ?? "", StringComparison.OrdinalIgnoreCase))
                            {
                                agentCombo.SelectedIndex = i;
                                break;
                            }
                        }
                        if (agentCombo.SelectedIndex < 0 && agentCombo.Items.Count > 0)
                            agentCombo.SelectedIndex = 0;
                        card.Controls.Add(agentCombo);

                        var pickerHelpLabel = new Label()
                        {
                            Text = "",
                            Left = 14, Top = warningTop + 70, Width = btnWidth - 28, Height = 18,
                            Font = new Font(FontFamily.GenericSansSerif, 7.9f),
                            ForeColor = FgDimGray, BackColor = Color.Transparent
                        };
                        card.Controls.Add(pickerHelpLabel);

                        var pickerEffectLabel = new Label()
                        {
                            Text = "",
                            Left = 14, Top = warningTop + 88, Width = btnWidth - 28, Height = 34,
                            Font = new Font(FontFamily.GenericSansSerif, 7.9f),
                            ForeColor = Color.FromArgb(185, 215, 255), BackColor = Color.Transparent
                        };
                        card.Controls.Add(pickerEffectLabel);

                        var saveAgentBtn = MakeDarkButton("Apply Mode", 194, warningTop + 40, 136, 32, AccentBlue, Color.White);
                        Action syncModePickerUi = () => {
                            var selectedChoice = agentCombo.SelectedItem as ModeChoice;
                            string selectedMode = selectedChoice == null ? "" : selectedChoice.Value;
                            bool isSameMode = ModeSelectionMatchesCurrent(selectedAgentType, selectedMode);
                            saveAgentBtn.Text = BuildPickerSaveButtonLabel(selectedAgentType, selectedMode);
                            saveAgentBtn.Enabled = !isSameMode;
                            saveAgentBtn.BackColor = isSameMode ? BgPanel : AccentBlue;
                            saveAgentBtn.ForeColor = isSameMode ? FgDimGray : Color.White;
                            pickerHelpLabel.Text = BuildChannelModePickerHelp(
                                readinessLevel,
                                recommendedActionType,
                                selectedAgentType,
                                selectedMode,
                                sessionStatus,
                                !string.IsNullOrWhiteSpace(sessionId)
                            );
                            pickerEffectLabel.Text = "Mode change effect: " + BuildModeSelectionPreview(
                                selectedAgentType,
                                selectedMode,
                                sessionStatus,
                                !string.IsNullOrWhiteSpace(sessionId)
                            );
                        };
                        saveAgentBtn.Click += (s, ev) => {
                            if (agentCombo.SelectedItem == null) return;
                            var selectedChoice = agentCombo.SelectedItem as ModeChoice;
                            string selectedMode = selectedChoice == null ? "" : selectedChoice.Value;
                            if (ModeSelectionMatchesCurrent(selectedAgentType, selectedMode))
                                return;
                            var confirm = MessageBox.Show(
                                BuildModeChangeConfirmMessage(
                                    selectedAgentType,
                                    selectedMode,
                                    sessionStatus,
                                    !string.IsNullOrWhiteSpace(sessionId)
                                ),
                                "Confirm Assigned Mode Change",
                                MessageBoxButtons.YesNo,
                                MessageBoxIcon.Question
                            );
                            if (confirm != DialogResult.Yes)
                                return;
                            bool success = string.IsNullOrWhiteSpace(selectedMode)
                                ? RunRegistryAction("clear-agent", "--channel-id", channelId)
                                : RunRegistryAction("set-agent", "--channel-id", channelId, "--agent-type", selectedMode);
                            if (success)
                                RebuildControlPanel();
                        };
                        card.Controls.Add(saveAgentBtn);
                        agentCombo.SelectedIndexChanged += (s, ev) => { syncModePickerUi(); };
                        syncModePickerUi();

                        if (!string.IsNullOrWhiteSpace(recommendedActionType))
                        {
                            var quickFixBtn = MakeDarkButton(BuildQuickFixButtonLabel(recommendedActionType, recommendedActionAgentType), 340, warningTop + 40, 124, 32, BgButton, Color.FromArgb(255, 214, 102));
                            quickFixBtn.Click += (s, ev) => {
                                string targetMode = recommendedActionType == "clear-agent" ? "" : recommendedActionAgentType;
                                var confirm = MessageBox.Show(
                                    BuildModeChangeConfirmMessage(
                                        selectedAgentType,
                                        targetMode,
                                        sessionStatus,
                                        !string.IsNullOrWhiteSpace(sessionId)
                                    ),
                                    "Confirm Suggested Fix",
                                    MessageBoxButtons.YesNo,
                                    MessageBoxIcon.Question
                                );
                                if (confirm != DialogResult.Yes)
                                    return;
                                bool success = recommendedActionType == "clear-agent"
                                    ? RunRegistryAction("clear-agent", "--channel-id", channelId)
                                    : RunRegistryAction("set-agent", "--channel-id", channelId, "--agent-type", recommendedActionAgentType);
                                if (success)
                                    RebuildControlPanel();
                            };
                            card.Controls.Add(quickFixBtn);
                        }

                        controlPanel.Controls.Add(card);
                        y += cardHeight + 10;
                        renderedIndex++;
                    }
                }
            }
            else
            {
                y = AddChannelWorkspaceFocusPanel(y, btnWidth);
            }
        }

        if (hasEnv && activeControlPanelTab == "agents")
        {
            y = AddAgentCatalogPanel(y, btnWidth);
        }

        if (hasEnv && activeControlPanelTab == "channels")
        {
            var footerSep = new Label() { Left = 25, Top = y, Width = btnWidth, Height = 1, BackColor = SepColor };
            controlPanel.Controls.Add(footerSep);
            y += 12;

            var footerStatus = new Label()
            {
                Text = botStarting
                    ? L("Bot is starting in the background", "봇이 백그라운드에서 시작 중입니다")
                    : running
                        ? L("Bot is running in the background", "봇이 백그라운드에서 실행 중입니다")
                        : L("Bot is currently stopped", "봇이 현재 중지되어 있습니다"),
                Left = 25, Top = y + 4, Width = btnWidth - 220, Height = 22,
                Font = UiFont(9.2f),
                ForeColor = FgGray, BackColor = Color.Transparent
            };
            controlPanel.Controls.Add(footerStatus);

            if (!botStarting)
            {
                var botActionBtn = MakeDarkButton(
                    running ? L("Restart", "다시 시작") : L("Start", "시작"),
                    btnWidth - 196, y - 2, 86, 32,
                    running ? BtnRestart : BgButton,
                    running ? Color.FromArgb(220, 180, 90) : FgWhite
                );
                botActionBtn.Click += (s, ev) => {
                    if (running)
                    {
                        RestartBot(null, null);
                    }
                    else
                    {
                        StartBot(null, null);
                    }
                };
                controlPanel.Controls.Add(botActionBtn);
            }

            var compactSettingsBtn = MakeDarkButton(L("Settings", "설정"), btnWidth - 100, y - 2, 86, 32, Color.FromArgb(36, 39, 45), FgWhite);
            compactSettingsBtn.Click += (s, ev) => {
                OpenSettings(null, null);
                UpdateStatus();
                BuildMenu();
            };
            controlPanel.Controls.Add(compactSettingsBtn);
            return;
        }

        bool useMinimalFooterRow = true;
        if (useMinimalFooterRow)
        {
            int footerButtonWidth = hasEnv ? (btnWidth - 10) / 2 : btnWidth;
            if (hasEnv)
            {
                if (running)
                {
                    var stopBtn = MakeDarkButton(L("Stop Bot", "봇 중지"), 25, y, footerButtonWidth, 36, Color.FromArgb(168, 88, 88), FgWhite);
                    stopBtn.Click += (s, ev) => { StopBot(null, null); RebuildControlPanel(); };
                    controlPanel.Controls.Add(stopBtn);
                }
                else if (botStarting)
                {
                    var startingBtn = MakeDarkButton(L("Starting...", "시작 중..."), 25, y, footerButtonWidth, 36, BgPanel, FgDimGray);
                    startingBtn.Enabled = false;
                    controlPanel.Controls.Add(startingBtn);
                }
                else
                {
                    var startBtn = MakeDarkButton(L("Start Bot", "봇 시작"), 25, y, footerButtonWidth, 36, Color.FromArgb(63, 111, 176), FgWhite);
                    startBtn.Click += (s, ev) => { StartBot(null, null); };
                    controlPanel.Controls.Add(startBtn);
                }
            }

            int settingsLeft = hasEnv ? 25 + footerButtonWidth + 10 : 25;
            int settingsWidth = hasEnv ? footerButtonWidth : btnWidth;
            var settingsBtn = MakeDarkButton(L("Settings", "설정"), settingsLeft, y, settingsWidth, 36, Color.FromArgb(34, 45, 58), Color.FromArgb(216, 223, 232));
            settingsBtn.Click += (s, ev) => {
                OpenSettings(null, null);
                UpdateStatus();
                BuildMenu();
            };
            controlPanel.Controls.Add(settingsBtn);
            return;
        }

        bool simplifiedFooter = true;
        if (simplifiedFooter)
        {
            if (hasEnv)
            {
                if (running)
                {
                    var stopBtn = MakeDarkButton(L("Stop Bot", "봇 중지"), 25, y, btnWidth, 38, BtnStop, Color.FromArgb(230, 120, 120));
                    stopBtn.Click += (s, ev) => { StopBot(null, null); RebuildControlPanel(); };
                    controlPanel.Controls.Add(stopBtn);
                }
                else if (botStarting)
                {
                    var startingBtn = MakeDarkButton(L("Starting...", "시작 중..."), 25, y, btnWidth, 38, BgPanel, FgDimGray);
                    startingBtn.Enabled = false;
                    controlPanel.Controls.Add(startingBtn);
                }
                else
                {
                    var startBtn = MakeDarkButton(L("Start Bot", "봇 시작"), 25, y, btnWidth, 38, BgButton, FgWhite);
                    startBtn.Click += (s, ev) => { StartBot(null, null); };
                    controlPanel.Controls.Add(startBtn);
                }
                y += 46;
            }

            var settingsBtn = MakeDarkButton(L("Settings", "설정"), 25, y, btnWidth, 38, BtnSettings, Color.FromArgb(100, 160, 240));
            settingsBtn.Click += (s, ev) => {
                OpenSettings(null, null);
                UpdateStatus();
                BuildMenu();
            };
            controlPanel.Controls.Add(settingsBtn);
            y += 46;
        }
        else
        {
        // Bot control buttons
        if (hasEnv)
        {
            if (running)
            {
                var stopBtn = MakeDarkButton(L("Stop Bot", "봇 중지"), 25, y, halfBtnWidth, 42, BtnStop, Color.FromArgb(230, 120, 120));
                stopBtn.Click += (s, ev) => { StopBot(null, null); RebuildControlPanel(); };
                controlPanel.Controls.Add(stopBtn);

                var restartBtn = MakeDarkButton(L("Restart Bot", "봇 재시작"), 25 + halfBtnWidth + 10, y, halfBtnWidth, 42, BtnRestart, Color.FromArgb(220, 180, 90));
                restartBtn.Click += (s, ev) => { RestartBot(null, null); };
                controlPanel.Controls.Add(restartBtn);
            }
            else if (botStarting)
            {
                var startingBtn = MakeDarkButton(L("Starting...", "시작 중..."), 25, y, btnWidth, 42, BgPanel, FgDimGray);
                startingBtn.Enabled = false;
                controlPanel.Controls.Add(startingBtn);
            }
            else
            {
                var startBtn = MakeDarkButton(L("Start Bot", "봇 시작"), 25, y, btnWidth, 42, BgButton, FgWhite);
                startBtn.Click += (s, ev) => { StartBot(null, null); };
                controlPanel.Controls.Add(startBtn);
            }
            y += 52;
        }

        // Settings button
        var settingsBtn = MakeDarkButton(L("Settings...", "설정..."), 25, y, btnWidth, 42, BtnSettings, Color.FromArgb(100, 160, 240));
        settingsBtn.Click += (s, ev) => {
            OpenSettings(null, null);
            UpdateStatus();
            BuildMenu();
        };
        controlPanel.Controls.Add(settingsBtn);
        y += 50;

        if (hasEnv)
        {
            // View Log
            var logBtn = MakeDarkButton(L("View Log", "로그 보기"), 25, y, halfBtnWidth, 42, BgButton, FgWhite);
            logBtn.Click += (s, ev) => { OpenLog(null, null); };
            controlPanel.Controls.Add(logBtn);

            // Open Folder
            var folderBtn = MakeDarkButton(L("Open Folder", "폴더 열기"), 25 + halfBtnWidth + 10, y, halfBtnWidth, 42, BgButton, FgWhite);
            folderBtn.Click += (s, ev) => { OpenFolder(null, null); };
            controlPanel.Controls.Add(folderBtn);
            y += 52;
        }

        }

        // Separator line
        var sep1 = new Label() { Left = 25, Top = y, Width = btnWidth, Height = 1, BackColor = SepColor };
        controlPanel.Controls.Add(sep1);
        y += 12;

        // Auto-start checkbox
        var autoCheck = new CheckBox()
        {
            Text = L("Auto Run on Startup", "시작 시 자동 실행"),
            Left = 25, Top = y, Width = btnWidth, Height = 22,
            Font = new Font(FontFamily.GenericSansSerif, 9.5f),
            ForeColor = FgWhite, BackColor = Color.Transparent,
            Checked = IsAutoStartEnabled()
        };
        autoCheck.CheckedChanged += (s, ev) => { ToggleAutoStart(null, null); };
        controlPanel.Controls.Add(autoCheck);
        y += 36;

        // Update button
        if (updateAvailable)
        {
            var updateBtn = MakeDarkButton(
                L("Update Available - Click to Update", "업데이트 가능 - 클릭하여 업데이트"),
                25, y, btnWidth, 42, AccentBlue, Color.White);
            updateBtn.Click += (s, ev) => { controlPanel.Close(); PerformUpdate(null, null); };
            controlPanel.Controls.Add(updateBtn);
            y += 52;
        }
        else
        {
            var checkUpdateBtn = MakeDarkButton(L("Check for Updates", "업데이트 확인"), 25, y, btnWidth, 42, BgButton, FgWhite);
            checkUpdateBtn.Click += (s, ev) => {
                CheckForUpdates();
                if (updateAvailable)
                {
                    RebuildControlPanel();
                }
                else
                {
                    MessageBox.Show(
                        L("You are running the latest version.", "최신 버전을 사용 중입니다."),
                        L("No Updates", "업데이트 없음"),
                        MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
            };
            controlPanel.Controls.Add(checkUpdateBtn);
            y += 52;
        }

        // Separator line
        var sep2 = new Label() { Left = 25, Top = y, Width = btnWidth, Height = 1, BackColor = SepColor };
        controlPanel.Controls.Add(sep2);
        y += 12;

        // Info message
        var infoLabel = new Label() {
            Text = L("Closing this window does not stop the bot.\nThe bot runs in the background. Check the tray icon for status.",
                      "이 창을 닫아도 봇은 중지되지 않습니다.\n봇은 백그라운드에서 실행됩니다. 트레이 아이콘에서 상태를 확인하세요."),
            Left = 25, Top = y, Width = btnWidth, Height = 40,
            ForeColor = FgDimGray, BackColor = Color.Transparent,
            Font = new Font(FontFamily.GenericSansSerif, 8.5f)
        };
        controlPanel.Controls.Add(infoLabel);
        y += 48;

        // Quit button
        var quitBtn = MakeDarkButton(L("Quit Bot", "봇 종료"), 25, y, btnWidth, 42, BgButton, FgGray);
        quitBtn.Click += (s, ev) => { controlPanel.Close(); QuitAll(null, null); };
        controlPanel.Controls.Add(quitBtn);
        y += 52;

        // Separator line
        var sep3 = new Label() { Left = 25, Top = y, Width = btnWidth, Height = 1, BackColor = SepColor };
        controlPanel.Controls.Add(sep3);
        y += 12;

        // GitHub link
        var ghLink = new LinkLabel()
        {
            Text = "Upstream GitHub Repo",
            Left = 25, Top = y, Width = btnWidth, Height = 20,
            TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font(FontFamily.GenericSansSerif, 8.5f),
            LinkColor = LinkBlue, BackColor = Color.Transparent
        };
        ghLink.LinkClicked += (s, ev) => { Process.Start("https://github.com/chadingTV/codex-discord"); };
        controlPanel.Controls.Add(ghLink);
        y += 22;

        // Issues link
        var issueLink = new LinkLabel()
        {
            Text = L("Bug Report / Feature Request (GitHub Issues)", "버그 신고 / 기능 요청 (GitHub Issues)"),
            Left = 25, Top = y, Width = btnWidth, Height = 20,
            TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font(FontFamily.GenericSansSerif, 8.5f),
            LinkColor = LinkBlue, BackColor = Color.Transparent
        };
        issueLink.LinkClicked += (s, ev) => { Process.Start("https://github.com/chadingTV/codex-discord/issues"); };
        controlPanel.Controls.Add(issueLink);
        y += 22;

        // Star request
        var starLabel = new Label()
        {
            Text = L("If you find this useful, please give it a Star on GitHub!",
                      "유용하셨다면 GitHub에서 Star를 눌러주세요!"),
            Left = 25, Top = y, Width = btnWidth, Height = 18,
            TextAlign = ContentAlignment.MiddleCenter,
            Font = new Font(FontFamily.GenericSansSerif, 8f),
            ForeColor = FgDimGray, BackColor = Color.Transparent
        };
        controlPanel.Controls.Add(starLabel);
        y += 28;

        int desiredHeight = y + 45;
        int minHeight = 760;
        int maxHeight = Screen.PrimaryScreen.WorkingArea.Height - 60;
        controlPanel.AutoScrollMinSize = new Size(0, y + 25);
        if (!wasVisible)
            controlPanel.Height = Math.Min(Math.Max(minHeight, desiredHeight), maxHeight);
        lastControlPanelClientWidth = controlPanel.ClientSize.Width;

        // Restore position if it was already visible
        if (wasVisible)
        {
            controlPanel.Location = pos;
        }

        controlPanel.ResumeLayout(true);
    }

    private void QuitAll(object sender, EventArgs e)
    {
        KillBot();
        trayIcon.Visible = false;
        Application.Exit();
    }

    private void RunCmd(string command, bool wait)
    {
        var proc = new Process();
        proc.StartInfo.FileName = "cmd.exe";
        proc.StartInfo.Arguments = "/c " + command;
        proc.StartInfo.UseShellExecute = false;
        proc.StartInfo.CreateNoWindow = true;
        proc.Start();
        if (wait) proc.WaitForExit();
    }

    protected override void OnFormClosing(FormClosingEventArgs e)
    {
        trayIcon.Visible = false;
        base.OnFormClosing(e);
    }

    [STAThread]
    static void Main()
    {
        // Kill any other CodexBotTray instances (handles leftover duplicates from updates)
        int myPid = Process.GetCurrentProcess().Id;
        foreach (var proc in Process.GetProcesses())
        {
            if (proc.Id != myPid && proc.ProcessName.StartsWith("CodexBotTray", StringComparison.OrdinalIgnoreCase))
            {
                try { proc.Kill(); proc.WaitForExit(3000); } catch { }
            }
        }
        Thread.Sleep(500);

        // Single instance check using named Mutex
        bool createdNew;
        using (var mutex = new Mutex(true, "CodexBotTray_SingleInstance", out createdNew))
        {
            if (!createdNew)
            {
                // Another instance is already running - exit silently
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new CodexBotTray());
        }
    }
}
