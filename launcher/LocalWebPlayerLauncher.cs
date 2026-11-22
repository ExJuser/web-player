// Web Player 的 Windows 托盘启动器。
//
// 它只做三件事：隐藏启动同目录的 LocalWebPlayer.Server.exe、提供托盘菜单、
// 用回环地址 + 随机 token 请求服务端优雅关闭。服务端仍然是原来的 SEA 控制台程序，
// 直接运行 Server.exe 可以看到日志；托盘启动器负责把控制台窗口藏起来。
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace LocalWebPlayer.Launcher
{
    internal static class Program
    {
        [STAThread]
        private static void Main(string[] args)
        {
            string appDir = Path.GetFullPath(Application.StartupPath);
            string root = ResolveDefaultRoot(appDir);
            bool noBrowser = false;
            bool localOnly = false;
            bool smokeTest = false;

            for (int index = 0; index < args.Length; index += 1)
            {
                string argument = args[index];
                if (argument == "--no-browser" || argument == "--silent")
                {
                    noBrowser = true;
                }
                else if (argument == "--smoke-test")
                {
                    smokeTest = true;
                    noBrowser = true;
                }
                else if (argument == "--local")
                {
                    localOnly = true;
                }
                else if (argument == "--root")
                {
                    if (index + 1 < args.Length)
                    {
                        root = args[index + 1];
                        index += 1;
                    }
                }
                else if (argument.StartsWith("--root=", StringComparison.Ordinal))
                {
                    root = argument.Substring("--root=".Length);
                }
            }
            root = Path.GetFullPath(root);

            string mutexName = "Local\\LocalWebPlayerTray_" + HashPath(root);
            bool createdNew;
            using (Mutex mutex = new Mutex(true, mutexName, out createdNew))
            {
                if (!createdNew)
                {
                    if (!noBrowser)
                    {
                        OpenBrowserForRoot(root);
                    }
                    return;
                }

                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
                Application.ThreadException += delegate(object sender, ThreadExceptionEventArgs eventArgs)
                {
                    AppendFatal(root, eventArgs.Exception);
                };
                try
                {
                    using (TrayContext context = new TrayContext(appDir, root, noBrowser, localOnly, smokeTest))
                    {
                        Application.Run(context);
                    }
                }
                catch (Exception error)
                {
                    AppendFatal(root, error);
                }
                GC.KeepAlive(mutex);
            }
        }

        // release 目录位于源码项目内时，默认使用项目根目录的 config 与数据，
        // 这样开发机上的托盘程序可以直接接着原来的媒体库和播放进度用。
        // 把 release 目录单独复制到别处后不存在这个标记，就退回启动器所在目录。
        private static string ResolveDefaultRoot(string appDir)
        {
            string current = appDir;
            for (int depth = 0; depth < 4; depth += 1)
            {
                string parent = Path.GetDirectoryName(current);
                if (String.IsNullOrEmpty(parent))
                {
                    break;
                }
                if (File.Exists(Path.Combine(parent, ".local-web-player-project")))
                {
                    return parent;
                }
                current = parent;
            }
            return appDir;
        }

        private static void AppendFatal(string root, Exception error)
        {
            try
            {
                string logDir = Path.Combine(root, "logs");
                Directory.CreateDirectory(logDir);
                File.AppendAllText(
                    Path.Combine(logDir, "launcher.log"),
                    "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] 启动器异常：" + error.ToString() + Environment.NewLine,
                    Encoding.UTF8);
            }
            catch
            {
            }
        }

        internal static int ReadConfiguredPort(string root)
        {
            string configPath = Path.Combine(root, "config", "app.json");
            try
            {
                if (File.Exists(configPath))
                {
                    string text = File.ReadAllText(configPath, Encoding.UTF8);
                    Match match = Regex.Match(text, "\"port\"\\s*:\\s*(\\d+)");
                    int port;
                    if (match.Success && Int32.TryParse(match.Groups[1].Value, out port) && port >= 1 && port <= 65535)
                    {
                        return port;
                    }
                }
            }
            catch
            {
            }
            return 3001;
        }

        internal static void OpenBrowserForRoot(string root)
        {
            try
            {
                string url = "http://127.0.0.1:" + ReadConfiguredPort(root).ToString();
                Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            }
            catch
            {
            }
        }

        private static string HashPath(string value)
        {
            using (SHA1 sha = SHA1.Create())
            {
                byte[] bytes = sha.ComputeHash(Encoding.UTF8.GetBytes(value.ToLowerInvariant()));
                StringBuilder builder = new StringBuilder(bytes.Length * 2);
                for (int index = 0; index < bytes.Length; index += 1)
                {
                    builder.Append(bytes[index].ToString("x2"));
                }
                return builder.ToString();
            }
        }
    }

    internal sealed class TrayContext : ApplicationContext
    {
        private readonly string appDir;
        private readonly string root;
        private readonly bool noBrowser;
        private readonly bool localOnly;
        private readonly bool smokeTest;
        private readonly string serverPath;
        private readonly string configPath;
        private readonly string dataDir;
        private readonly string logDir;
        private readonly string serverLogPath;
        private readonly string launcherLogPath;
        private readonly string controlToken;
        private readonly object logLock = new object();
        private readonly Icon trayIcon;
        private readonly NotifyIcon tray;
        private readonly ContextMenuStrip menu;
        private readonly ToolStripMenuItem statusItem;
        private readonly ToolStripMenuItem openWebItem;
        private readonly ToolStripMenuItem restartItem;
        private readonly System.Windows.Forms.Timer pollTimer;

        private Process server;
        private string baseUrl;
        private bool starting;
        private bool ready;
        private bool shuttingDown;
        private bool exiting;
        private bool disposed;
        private bool openWhenReady;
        private DateTime startDeadline;

        public TrayContext(string appDir, string root, bool noBrowser, bool localOnly, bool smokeTest)
        {
            this.appDir = appDir;
            this.root = root;
            this.noBrowser = noBrowser;
            this.localOnly = localOnly;
            this.smokeTest = smokeTest;
            this.serverPath = Path.Combine(appDir, "LocalWebPlayer.Server.exe");
            this.configPath = Path.Combine(root, "config", "app.json");
            this.dataDir = Path.Combine(root, ".local-web-player-data");
            this.logDir = Path.Combine(root, "logs");
            this.serverLogPath = Path.Combine(this.logDir, "server.log");
            this.launcherLogPath = Path.Combine(this.logDir, "launcher.log");
            this.controlToken = CreateToken();
            this.baseUrl = "http://127.0.0.1:" + Program.ReadConfiguredPort(root).ToString();

            Directory.CreateDirectory(this.dataDir);
            Directory.CreateDirectory(this.logDir);
            LogLauncher("启动器已启动，root=" + root);

            this.trayIcon = LoadIcon();
            this.statusItem = new ToolStripMenuItem("正在启动…");
            this.statusItem.Enabled = false;

            this.openWebItem = new ToolStripMenuItem("打开 Web UI");
            this.openWebItem.Enabled = false;
            this.openWebItem.Click += delegate { OpenWebUi(); };

            ToolStripMenuItem dataItem = new ToolStripMenuItem("打开数据目录");
            dataItem.Click += delegate { OpenDataDirectory(); };
            ToolStripMenuItem configItem = new ToolStripMenuItem("打开设置文件");
            configItem.Click += delegate { OpenConfigFile(); };
            ToolStripMenuItem logItem = new ToolStripMenuItem("打开日志目录");
            logItem.Click += delegate { OpenLogDirectory(); };

            this.restartItem = new ToolStripMenuItem("重启服务器");
            this.restartItem.Enabled = false;
            this.restartItem.Click += delegate { RestartServer(); };

            ToolStripMenuItem exitItem = new ToolStripMenuItem("退出 Local Web Player");
            exitItem.Click += delegate { ExitApplication(); };

            this.menu = new ContextMenuStrip();
            this.menu.ShowImageMargin = false;
            this.menu.Items.Add(this.statusItem);
            this.menu.Items.Add(new ToolStripSeparator());
            this.menu.Items.Add(this.openWebItem);
            this.menu.Items.Add(dataItem);
            this.menu.Items.Add(configItem);
            this.menu.Items.Add(logItem);
            this.menu.Items.Add(new ToolStripSeparator());
            this.menu.Items.Add(this.restartItem);
            this.menu.Items.Add(exitItem);

            this.tray = new NotifyIcon();
            this.tray.Icon = this.trayIcon;
            this.tray.Text = "Local Web Player";
            this.tray.ContextMenuStrip = this.menu;
            this.tray.Visible = true;
            this.tray.DoubleClick += delegate { OpenWebUi(); };

            this.pollTimer = new System.Windows.Forms.Timer();
            this.pollTimer.Interval = 300;
            this.pollTimer.Tick += delegate { Poll(); };

            StartServer(true);
        }

        private static Icon LoadIcon()
        {
            try
            {
                Icon icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (icon != null)
                {
                    return icon;
                }
            }
            catch
            {
            }
            return (Icon)SystemIcons.Application.Clone();
        }

        private static string CreateToken()
        {
            byte[] bytes = new byte[32];
            using (RNGCryptoServiceProvider random = new RNGCryptoServiceProvider())
            {
                random.GetBytes(bytes);
            }
            StringBuilder builder = new StringBuilder(bytes.Length * 2);
            for (int index = 0; index < bytes.Length; index += 1)
            {
                builder.Append(bytes[index].ToString("x2"));
            }
            return builder.ToString();
        }

        private static string Quote(string value)
        {
            return "\"" + value + "\"";
        }

        private void StartServer(bool openBrowserWhenReady)
        {
            if (this.exiting)
            {
                return;
            }
            if (this.server != null)
            {
                return;
            }
            if (!File.Exists(this.serverPath))
            {
                FailStartup("找不到服务端程序：" + this.serverPath);
                return;
            }

            RotateServerLog();
            this.openWhenReady = openBrowserWhenReady;
            this.starting = true;
            this.ready = false;
            this.shuttingDown = false;
            this.startDeadline = DateTime.UtcNow.AddSeconds(30);
            SetStatus("正在启动…", "Local Web Player（启动中）");

            StringBuilder arguments = new StringBuilder();
            arguments.Append("--root ");
            arguments.Append(Quote(this.root));
            arguments.Append(" --no-open");
            if (this.localOnly)
            {
                arguments.Append(" --local");
            }

            ProcessStartInfo info = new ProcessStartInfo();
            info.FileName = this.serverPath;
            info.Arguments = arguments.ToString();
            info.WorkingDirectory = this.root;
            info.UseShellExecute = false;
            info.CreateNoWindow = true;
            info.WindowStyle = ProcessWindowStyle.Hidden;
            info.RedirectStandardOutput = true;
            info.RedirectStandardError = true;
            info.StandardOutputEncoding = Encoding.UTF8;
            info.StandardErrorEncoding = Encoding.UTF8;

            Process process = new Process();
            process.StartInfo = info;
            process.OutputDataReceived += delegate(object sender, DataReceivedEventArgs eventArgs)
            {
                if (eventArgs.Data != null)
                {
                    AppendServerLog(eventArgs.Data);
                }
            };
            process.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs eventArgs)
            {
                if (eventArgs.Data != null)
                {
                    AppendServerLog(eventArgs.Data);
                }
            };

            this.server = process;
            string previousToken = Environment.GetEnvironmentVariable("LOCAL_WEB_PLAYER_CONTROL_TOKEN");
            Environment.SetEnvironmentVariable("LOCAL_WEB_PLAYER_CONTROL_TOKEN", this.controlToken);
            try
            {
                process.Start();
                process.BeginOutputReadLine();
                process.BeginErrorReadLine();
                LogLauncher("服务端已启动，PID=" + process.Id.ToString());
            }
            catch (Exception error)
            {
                this.server = null;
                try
                {
                    if (!process.HasExited)
                    {
                        process.Kill();
                    }
                }
                catch
                {
                }
                try
                {
                    process.Dispose();
                }
                catch
                {
                }
                FailStartup("无法启动服务端：" + error.Message);
                return;
            }
            finally
            {
                Environment.SetEnvironmentVariable("LOCAL_WEB_PLAYER_CONTROL_TOKEN", previousToken);
            }

            this.restartItem.Enabled = true;
            this.pollTimer.Start();
        }

        private void Poll()
        {
            if (this.exiting || this.disposed || this.server == null)
            {
                return;
            }

            bool hasExited = false;
            int exitCode = 0;
            try
            {
                hasExited = this.server.HasExited;
                if (hasExited)
                {
                    exitCode = this.server.ExitCode;
                }
            }
            catch
            {
                hasExited = true;
                exitCode = -1;
            }

            if (hasExited)
            {
                if (this.shuttingDown)
                {
                    return;
                }
                HandleUnexpectedExit(exitCode);
                return;
            }

            if (!this.starting)
            {
                return;
            }
            if (ProbeReady())
            {
                this.starting = false;
                this.ready = true;
                this.pollTimer.Stop();
                this.statusItem.Text = "运行中 · v" + LauncherBuildInfo.Version;
                this.openWebItem.Enabled = true;
                this.restartItem.Enabled = true;
                this.tray.Text = "Local Web Player（运行中）";
                LogLauncher("服务端就绪：" + this.baseUrl);
                this.tray.ShowBalloonTip(3000, "Local Web Player", "服务已启动：" + this.baseUrl, ToolTipIcon.Info);
                if (this.openWhenReady && !this.noBrowser)
                {
                    OpenWebUi();
                }
                this.openWhenReady = false;
                if (this.smokeTest)
                {
                    LogLauncher("冒烟测试：服务已就绪，开始退出");
                    ExitApplication();
                }
                return;
            }

            if (DateTime.UtcNow > this.startDeadline)
            {
                FailStartup("服务端启动超时，请查看日志：" + this.serverLogPath);
            }
        }

        private bool ProbeReady()
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(this.baseUrl + "/api/local-config");
            request.Method = "GET";
            request.Timeout = 800;
            request.ReadWriteTimeout = 800;
            request.Proxy = null;
            request.KeepAlive = false;
            request.AllowAutoRedirect = false;
            try
            {
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    return (int)response.StatusCode == 200;
                }
            }
            catch
            {
                return false;
            }
        }

        private void HandleUnexpectedExit(int exitCode)
        {
            this.starting = false;
            this.ready = false;
            this.pollTimer.Stop();
            this.statusItem.Text = "已停止";
            this.openWebItem.Enabled = false;
            this.restartItem.Enabled = true;
            this.tray.Text = "Local Web Player（已停止）";
            LogLauncher("服务端意外退出，退出码=" + exitCode.ToString());
            DisposeServer();
            this.tray.ShowBalloonTip(
                8000,
                "Local Web Player",
                "服务端已退出（退出码 " + exitCode.ToString() + "），可在托盘菜单里重启，日志见 " + this.serverLogPath,
                ToolTipIcon.Error);
        }

        private void FailStartup(string message)
        {
            this.starting = false;
            this.ready = false;
            this.pollTimer.Stop();
            this.statusItem.Text = "启动失败";
            this.openWebItem.Enabled = false;
            this.restartItem.Enabled = true;
            this.tray.Text = "Local Web Player（启动失败）";
            LogLauncher("启动失败：" + message);
            this.tray.ShowBalloonTip(10000, "Local Web Player", message, ToolTipIcon.Error);
        }

        private void SetStatus(string menuText, string trayText)
        {
            this.statusItem.Text = menuText;
            this.tray.Text = trayText;
        }

        private void OpenWebUi()
        {
            if (!this.ready)
            {
                if (this.starting)
                {
                    this.openWhenReady = true;
                }
                return;
            }
            try
            {
                Process.Start(new ProcessStartInfo(this.baseUrl) { UseShellExecute = true });
            }
            catch (Exception error)
            {
                ShowBalloon("无法打开浏览器：" + error.Message);
            }
        }

        private void OpenDataDirectory()
        {
            try
            {
                Directory.CreateDirectory(this.dataDir);
                Process.Start(new ProcessStartInfo("explorer.exe", Quote(this.dataDir)) { UseShellExecute = true });
            }
            catch (Exception error)
            {
                ShowBalloon("无法打开数据目录：" + error.Message);
            }
        }

        private void OpenConfigFile()
        {
            try
            {
                if (!File.Exists(this.configPath))
                {
                    ShowBalloon("设置文件还没有生成，请先让服务端启动一次：" + this.configPath);
                    return;
                }
                Process.Start(new ProcessStartInfo("notepad.exe", Quote(this.configPath)) { UseShellExecute = true });
            }
            catch (Exception error)
            {
                ShowBalloon("无法打开设置文件：" + error.Message);
            }
        }

        private void OpenLogDirectory()
        {
            try
            {
                Directory.CreateDirectory(this.logDir);
                Process.Start(new ProcessStartInfo("explorer.exe", Quote(this.logDir)) { UseShellExecute = true });
            }
            catch (Exception error)
            {
                ShowBalloon("无法打开日志目录：" + error.Message);
            }
        }

        private void RestartServer()
        {
            if (this.exiting || this.starting || this.shuttingDown)
            {
                return;
            }
            this.shuttingDown = true;
            this.ready = false;
            this.pollTimer.Stop();
            this.openWebItem.Enabled = false;
            this.restartItem.Enabled = false;
            SetStatus("正在重启…", "Local Web Player（重启中）");
            LogLauncher("请求重启服务端");
            StopServerAndWait(10000);
            this.shuttingDown = false;
            StartServer(false);
        }

        private void ExitApplication()
        {
            if (this.exiting)
            {
                return;
            }
            this.exiting = true;
            this.pollTimer.Stop();
            this.openWebItem.Enabled = false;
            this.restartItem.Enabled = false;
            SetStatus("正在退出…", "Local Web Player（退出中）");
            LogLauncher("请求退出");
            StopServerAndWait(8000);
            this.tray.Visible = false;
            ExitThread();
        }

        private bool RequestShutdown()
        {
            HttpWebRequest request = (HttpWebRequest)WebRequest.Create(this.baseUrl + "/api/standalone/shutdown");
            request.Method = "POST";
            request.ContentLength = 0;
            request.Timeout = 3000;
            request.ReadWriteTimeout = 3000;
            request.Proxy = null;
            request.KeepAlive = false;
            request.Headers["X-Standalone-Token"] = this.controlToken;
            try
            {
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                {
                    return (int)response.StatusCode == 204;
                }
            }
            catch (WebException error)
            {
                HttpWebResponse response = error.Response as HttpWebResponse;
                if (response == null)
                {
                    return false;
                }
                int status = (int)response.StatusCode;
                response.Close();
                return status == 204;
            }
            catch
            {
                return false;
            }
        }

        private void StopServerAndWait(int timeoutMs)
        {
            Process current = this.server;
            if (current == null)
            {
                return;
            }

            bool hasExited = false;
            try
            {
                hasExited = current.HasExited;
            }
            catch
            {
                hasExited = true;
            }
            if (!hasExited)
            {
                LogLauncher("请求服务端优雅关闭，PID=" + current.Id.ToString());
                RequestShutdown();
            }

            DateTime deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            while (DateTime.UtcNow < deadline)
            {
                try
                {
                    if (current.HasExited)
                    {
                        break;
                    }
                }
                catch
                {
                    break;
                }
                Thread.Sleep(100);
            }

            try
            {
                if (!current.HasExited)
                {
                    LogLauncher("服务端未在超时内退出，强制结束进程树，PID=" + current.Id.ToString());
                    KillProcessTree(current.Id);
                    current.WaitForExit(5000);
                }
            }
            catch
            {
            }

            try
            {
                current.Dispose();
            }
            catch
            {
            }
            if (object.ReferenceEquals(this.server, current))
            {
                this.server = null;
            }
        }

        private void KillProcessTree(int processId)
        {
            try
            {
                ProcessStartInfo info = new ProcessStartInfo("taskkill.exe", "/PID " + processId.ToString() + " /T /F");
                info.UseShellExecute = false;
                info.CreateNoWindow = true;
                info.WindowStyle = ProcessWindowStyle.Hidden;
                using (Process killer = Process.Start(info))
                {
                    if (killer != null)
                    {
                        killer.WaitForExit(5000);
                    }
                }
            }
            catch (Exception error)
            {
                LogLauncher("taskkill 失败：" + error.Message);
            }
        }

        private void DisposeServer()
        {
            Process current = this.server;
            this.server = null;
            if (current == null)
            {
                return;
            }
            try
            {
                current.Dispose();
            }
            catch
            {
            }
        }

        private void ShowBalloon(string message)
        {
            try
            {
                this.tray.ShowBalloonTip(8000, "Local Web Player", message, ToolTipIcon.Warning);
            }
            catch
            {
            }
        }

        private void RotateServerLog()
        {
            try
            {
                FileInfo info = new FileInfo(this.serverLogPath);
                if (info.Exists && info.Length > 5 * 1024 * 1024)
                {
                    string previous = this.serverLogPath + ".1";
                    if (File.Exists(previous))
                    {
                        File.Delete(previous);
                    }
                    File.Move(this.serverLogPath, previous);
                }
            }
            catch
            {
            }
        }

        private void LogLauncher(string message)
        {
            lock (this.logLock)
            {
                try
                {
                    Directory.CreateDirectory(this.logDir);
                    File.AppendAllText(
                        this.launcherLogPath,
                        "[" + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "] " + message + Environment.NewLine,
                        Encoding.UTF8);
                }
                catch
                {
                }
            }
        }

        private void AppendServerLog(string line)
        {
            lock (this.logLock)
            {
                try
                {
                    Directory.CreateDirectory(this.logDir);
                    File.AppendAllText(this.serverLogPath, line + Environment.NewLine, Encoding.UTF8);
                }
                catch
                {
                }
            }
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing && !this.disposed)
            {
                this.disposed = true;
                if (this.pollTimer != null)
                {
                    this.pollTimer.Stop();
                    this.pollTimer.Dispose();
                }
                if (this.tray != null)
                {
                    this.tray.Visible = false;
                    this.tray.Dispose();
                }
                if (this.menu != null)
                {
                    this.menu.Dispose();
                }
                if (this.trayIcon != null)
                {
                    this.trayIcon.Dispose();
                }
                if (this.server != null)
                {
                    try
                    {
                        if (!this.server.HasExited)
                        {
                            KillProcessTree(this.server.Id);
                        }
                    }
                    catch
                    {
                    }
                    try
                    {
                        this.server.Dispose();
                    }
                    catch
                    {
                    }
                }
            }
            base.Dispose(disposing);
        }
    }
}
