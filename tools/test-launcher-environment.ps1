# Test fixture: CreateProcessW accepts an environment block with duplicate names.
# Start-Process and Node child_process cannot construct that block themselves.
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;

public static class LauncherEnvironmentFixture {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct StartupInfo {
        public int size;
        public string reserved, desktop, title;
        public int x, y, width, height, columns, rows, fill, flags;
        public short show, reservedSize;
        public IntPtr reservedData, input, output, error;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo {
        public IntPtr process, thread;
        public int pid, tid;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string app, StringBuilder command,
        IntPtr processAttributes, IntPtr threadAttributes, bool inheritHandles,
        int flags, IntPtr environment, string directory, ref StartupInfo startup,
        out ProcessInfo process);
    [DllImport("kernel32.dll")] private static extern IntPtr GetStdHandle(int stream);
    [DllImport("kernel32.dll")] private static extern uint WaitForSingleObject(IntPtr handle, uint delay);
    [DllImport("kernel32.dll")] private static extern bool GetExitCodeProcess(IntPtr handle, out int code);
    [DllImport("kernel32.dll")] private static extern bool TerminateProcess(IntPtr handle, int code);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);

    public static int Run(string app, string command, string[] environment) {
        Array.Sort(environment, StringComparer.OrdinalIgnoreCase);
        var startup = new StartupInfo {
            size = Marshal.SizeOf(typeof(StartupInfo)), flags = 0x100,
            input = GetStdHandle(-10), output = GetStdHandle(-11), error = GetStdHandle(-12)
        };
        var block = Marshal.StringToHGlobalUni(String.Join("\0", environment) + "\0\0");
        ProcessInfo child;
        try {
            if (!CreateProcess(app, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero,
                true, 0x400, block, null, ref startup, out child)) {
                throw new Win32Exception(Marshal.GetLastWin32Error());
            }
        } finally {
            Marshal.FreeHGlobal(block);
        }
        try {
            if (WaitForSingleObject(child.process, 15000) != 0) {
                TerminateProcess(child.process, 1);
                throw new TimeoutException("Fixture child did not exit");
            }
            int code;
            if (!GetExitCodeProcess(child.process, out code)) throw new InvalidOperationException();
            return code;
        } finally {
            CloseHandle(child.thread);
            CloseHandle(child.process);
        }
    }
}
'@

$nativeEnvironment = [Environment]::GetEnvironmentVariables('Process')
$entries = @(foreach ($entry in $nativeEnvironment.GetEnumerator()) {
  if ($entry.Key -notin @('HTTP_PROXY', 'SKETCH_FIXTURE_MIXED', 'SKETCH_FIXTURE_EMPTY')) { "$($entry.Key)=$($entry.Value)" }
})
$entries += 'HTTP_PROXY=fixture-uppercase', 'http_proxy=fixture-lowercase', 'Sketch_Fixture_Mixed=first', 'sketch_fixture_mixed=second'
$entries += 'SKETCH_FIXTURE_EMPTY=', 'sketch_fixture_empty='
$script = @'
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$names = [Environment]::GetEnvironmentVariables('Process')
if (-not ($names.ContainsKey('HTTP_PROXY') -and $names.ContainsKey('http_proxy') -and
          $names.ContainsKey('Sketch_Fixture_Mixed') -and $names.ContainsKey('sketch_fixture_mixed') -and
          $names.ContainsKey('SKETCH_FIXTURE_EMPTY') -and $names.ContainsKey('sketch_fixture_empty'))) {
  throw 'Fixture did not inject duplicate environment names'
}
Write-Output 'Raw duplicate keys confirmed'
& $env:SKETCH_TEST_LAUNCHER -Port $env:SKETCH_TEST_PORT
exit $LASTEXITCODE
'@
$childScript = Join-Path (Split-Path -Parent $env:SKETCH_TEST_LAUNCHER) 'environment-test-child.ps1'
Set-Content -LiteralPath $childScript -Value $script -Encoding Ascii
$powershell = Join-Path $PSHOME 'powershell.exe'
exit [LauncherEnvironmentFixture]::Run($powershell, "`"$powershell`" -NoProfile -ExecutionPolicy Bypass -File `"$childScript`"", $entries)
