using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Security.Cryptography;

[assembly: AssemblyTitle("安装并启动助手")]
[assembly: AssemblyCompany("SheenCity AI教学平台")]
[assembly: AssemblyProduct("SheenCity AI教学平台")]
[assembly: AssemblyDescription("3D 光影画室本机助手")]

class Installer {
    static int Main() {
        try {
            string script = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, @"tools\install-companion.ps1");
            using (var file = File.OpenRead(script))
            using (var sha = SHA256.Create()) {
                var hash = BitConverter.ToString(sha.ComputeHash(file)).Replace("-", "").ToLowerInvariant();
                if (hash != "INSTALL_HASH") throw new InvalidDataException("安装文件校验失败。");
                var shell = Path.Combine(Environment.SystemDirectory, @"WindowsPowerShell\v1.0\powershell.exe");
                using (var child = Process.Start(new ProcessStartInfo(shell,
                    "-NoProfile -ExecutionPolicy Bypass -File \"" + script + "\"") { UseShellExecute = false })) {
                    child.WaitForExit();
                    if (child.ExitCode == 0) return 0;
                }
            }
        } catch (Exception e) { Console.Error.WriteLine(e.Message); }
        Console.Error.WriteLine("请完整解压助手安装包后重试。按回车键关闭。");
        Console.ReadLine();
        return 1;
    }
}
