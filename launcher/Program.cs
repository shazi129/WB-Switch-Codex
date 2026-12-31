using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

[assembly: AssemblyTitle("WB-Switch-Codex")]
[assembly: AssemblyProduct("WB-Switch-Codex")]
[assembly: AssemblyDescription("WorkBuddy Code and isolated Codex launcher")]
[assembly: AssemblyVersion("0.1.0.0")]

internal static class Program
{
    const string Title = "WB-Switch-Codex";

    static string FindCode()
    {
        foreach (string part in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            string dir = part.Trim().Trim('"');
            if (!Path.IsPathRooted(dir)) continue;
            string cli = Path.Combine(dir, "code.cmd");
            if (File.Exists(cli)) return cli;
        }
        foreach (string root in new[] {
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs"),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),
            Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86)
        })
        {
            if (String.IsNullOrEmpty(root)) continue;
            string cli = Path.Combine(root, "Microsoft VS Code", "bin", "code.cmd");
            if (File.Exists(cli)) return cli;
        }
        throw new FileNotFoundException("未找到 Visual Studio Code，请先安装或将 code.cmd 所在目录加入 PATH。");
    }

    static void Extract(string folder)
    {
        Assembly exe = Assembly.GetExecutingAssembly();
        string prefix = Path.GetFullPath(folder) + Path.DirectorySeparatorChar;
        foreach (string name in exe.GetManifestResourceNames())
        {
            if (!name.StartsWith("payload/", StringComparison.Ordinal)) continue;
            string target = Path.GetFullPath(Path.Combine(folder, name.Substring("payload/".Length)));
            if (!target.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
            Directory.CreateDirectory(Path.GetDirectoryName(target));
            using (Stream source = exe.GetManifestResourceStream(name))
            using (FileStream output = new FileStream(target, FileMode.CreateNew))
                source.CopyTo(output);
        }
        if (!File.Exists(Path.Combine(folder, "package.json"))) throw new InvalidDataException();
    }

    static int Launch(string cli, string root, bool check)
    {
        string folder = Path.Combine(root, "extension");
        Extract(folder);
        // Delegate to the installed VS Code CLI so version-specific Electron paths stay with VS Code.
        // Keep dynamic paths in quoted environment expansions, never include user arguments.
        string command = "\"%WB_CLI%\" --new-window --extensionDevelopmentPath=\"%WB_EXTENSION%\"";
        if (check)
            command += " --wait --user-data-dir=\"%WB_TEMP%\\profile\" --extensions-dir=\"%WB_TEMP%\\extensions\""
                     + " --extensionTestsPath=\"%WB_EXTENSION%\\check.js\" --skip-welcome --skip-release-notes";
        var info = new ProcessStartInfo(Path.Combine(Environment.SystemDirectory, "cmd.exe"),
            "/d /v:off /s /c \"" + command + "\"");
        info.UseShellExecute = false;
        info.CreateNoWindow = true;
        info.WorkingDirectory = root;
        info.EnvironmentVariables["WB_CLI"] = cli;
        info.EnvironmentVariables["WB_EXTENSION"] = folder;
        info.EnvironmentVariables["WB_TEMP"] = root;
        info.EnvironmentVariables.Remove("VSCODE_IPC_HOOK_CLI");
        using (Process child = Process.Start(info))
        {
            child.WaitForExit();
            if (child.ExitCode != 0) throw new InvalidOperationException("VS Code 启动或测试失败。");
        }
        if (check) return File.Exists(Path.Combine(folder, "check.ok")) ? 0 : 2;
        // With an empty window the CLI may return before VS Code loads entry.js,
        // even with --wait. Keep the payload alive for the actual extension host.
        string marker = Path.Combine(folder, "host.pid");
        for (int i = 0; i < 480; i++)
        {
            int pid;
            if (File.Exists(marker) && Int32.TryParse(File.ReadAllText(marker), out pid))
            {
                try
                {
                    using (Process host = Process.GetProcessById(pid)) host.WaitForExit();
                }
                catch (ArgumentException) { /* Already closed. */ }
                return 0;
            }
            System.Threading.Thread.Sleep(250);
        }
        throw new TimeoutException("扩展宿主未能加载，请关闭空白测试窗口后重试。");
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool check = args.Length == 1 && args[0] == "--check";
        if (args.Length != 0 && !check) return 64;
        string temp = Path.GetFullPath(Path.GetTempPath());
        string root = Path.Combine(temp, "wb-switch-host-" + Guid.NewGuid().ToString("N"));
        try
        {
            string cli = FindCode();
            Directory.CreateDirectory(root);
            return Launch(cli, root, check);
        }
        catch (Exception ex)
        {
            if (!check) MessageBox.Show(ex.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        finally
        {
            // Only remove this invocation's private directory after the host has released it.
            if (Path.GetFullPath(root).StartsWith(temp, StringComparison.OrdinalIgnoreCase))
            {
                for (int i = 0; i < 10 && Directory.Exists(root); i++)
                {
                    try { Directory.Delete(root, true); }
                    catch (IOException) { System.Threading.Thread.Sleep(250); }
                    catch (UnauthorizedAccessException) { break; }
                }
            }
        }
    }
}
