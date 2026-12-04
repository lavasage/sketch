param([int]$Port = 0, [string]$Url = "")

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

function Remove-DuplicateProcessEnvironmentVariables {
  $variables = [Environment]::GetEnvironmentVariables('Process')
  foreach ($group in ($variables.Keys | Group-Object { $_.ToUpperInvariant() })) {
    if ($group.Count -lt 2) { continue }
    $key = $group.Name
    $value = if ($variables.ContainsKey($key)) { $variables[$key] } else { $variables[$group.Group[0]] }
    # Windows matches names case-insensitively when deleting. Remove every copy before restoring one.
    foreach ($duplicate in $group.Group) {
      [Environment]::SetEnvironmentVariable($duplicate, $null, 'Process')
    }
    if ($value -ne '') {
      [Environment]::SetEnvironmentVariable($key, $value, 'Process')
      continue
    }

    # .NET Framework treats an empty value as deletion. Keep a single empty entry via Win32.
    if (-not ('Sketch.SketchLauncherEnvironment' -as [type])) {
      Add-Type -Name SketchLauncherEnvironment -Namespace Sketch -MemberDefinition @'
        [System.Runtime.InteropServices.DllImport("kernel32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode, SetLastError = true)]
        public static extern bool SetEnvironmentVariable(string name, string value);
'@
    }
    if (-not [Sketch.SketchLauncherEnvironment]::SetEnvironmentVariable($key, '')) {
      throw [ComponentModel.Win32Exception]::new([Runtime.InteropServices.Marshal]::GetLastWin32Error())
    }
  }
}

function Open-ClassroomWindow([string]$TargetUrl) {
  foreach ($base in @(${env:ProgramFiles(x86)}, $env:ProgramFiles, $env:LOCALAPPDATA)) {
    if (-not $base) { continue }
    $edge = Join-Path $base "Microsoft\Edge\Application\msedge.exe"
    if (Test-Path -LiteralPath $edge -PathType Leaf) {
      $profileDir = Join-Path $env:LOCALAPPDATA "Sketch\AppWindowProfile"
      Start-Process -FilePath $edge -ArgumentList @("--app=`"$TargetUrl`"", "--start-maximized", "--user-data-dir=`"$profileDir`"")
      return
    }
  }
  Start-Process $TargetUrl
}

function Show-Classroom([string]$TargetUrl) {
  $page = Invoke-WebRequest "http://127.0.0.1:$Port/blender" -TimeoutSec 5 -UseBasicParsing
  if ($page.StatusCode -ne 200 -or $page.Headers['Content-Type'] -notlike 'text/html*') {
    throw "网页文件缺失或无法读取，请重新完整解压课堂包。"
  }
  Open-ClassroomWindow $TargetUrl
}

function Test-Classroom {
  & (Join-Path $PSScriptRoot "probe-classroom.ps1") -Port $Port -PackageBuild $packageBuild -DataDir $data
}

function Stop-ForOccupiedPort([string]$Probe) {
  switch ($Probe) {
    "other-data-dir" { throw "端口 $Port 正运行另一份课堂（数据目录不同）。请关闭原课堂服务窗口，或使用 -Port 指定新端口。" }
    "old-classroom" { throw "端口 $Port 正运行另一版课堂。请关闭原课堂服务窗口，再双击此包。" }
    "other-service" { throw "端口 $Port 已被其他程序占用。请在包目录打开命令提示符，运行 `"启动课堂.cmd`" -Port 47822。" }
  }
}

try {
  Remove-DuplicateProcessEnvironmentVariables
  if ($Port -eq 0) { $Port = if ($env:SKETCH_PORT) { [int]$env:SKETCH_PORT } else { 47821 } }
  if ($Port -lt 1 -or $Port -gt 65535) { throw "端口应在 1 到 65535 之间。" }
  $root = Split-Path -Parent $PSScriptRoot
  $target = if ($Url) { $Url } elseif ($env:SKETCH_COURSE_URL) { $env:SKETCH_COURSE_URL } else { "http://127.0.0.1:$Port/blender" }
  $manifest = Join-Path $root "产物清单.json"
  if (-not (Test-Path -LiteralPath $manifest -PathType Leaf)) { throw "请完整解压课堂包，再双击启动课堂.cmd。" }
  $packageBuild = (Get-Content -LiteralPath $manifest -Raw -Encoding UTF8 | ConvertFrom-Json).packageBuild
  if ($packageBuild -cnotmatch '^[a-f0-9]{64}$') { throw "课堂包构建标识无效，请重新完整解压。" }

  $data = if ($env:SKETCH_LOCAL_DATA_DIR) { $env:SKETCH_LOCAL_DATA_DIR } else { Join-Path $env:LOCALAPPDATA "Sketch\课堂数据" }
  if (-not [IO.Path]::IsPathRooted($data)) { $data = Join-Path $root $data }
  $data = [IO.Path]::GetFullPath($data)

  $probe = Test-Classroom
  if ($probe -eq "classroom-ok") { Show-Classroom $target; exit 0 }
  Stop-ForOccupiedPort $probe

  $logs = Join-Path $data "logs"
  [IO.Directory]::CreateDirectory($logs) | Out-Null
  $logBase = Join-Path $logs "launch-$Port-$PID"
  $node = Join-Path $root "runtime\node.exe"
  if (-not (Test-Path -LiteralPath $node -PathType Leaf)) { throw "未找到包内运行时 runtime\node.exe，请重新完整解压。" }
  $arguments = @(
    (Join-Path $root "app\connector\main.ts"),
    "--port", "$Port",
    "--data-dir", $data,
    "--web", (Join-Path $root "app\web"),
    "--templates", (Join-Path $root "app\templates"),
    "--updates", (Join-Path $root "app\web\downloads"),
    "--package-build", $packageBuild
  )
  # Windows PowerShell joins ArgumentList with spaces. Escape a trailing backslash before a closing quote.
  $quoted = $arguments | ForEach-Object { '"' + ($_ -replace '(\\+)$', '$1$1') + '"' }
  $service = Start-Process -FilePath $node -ArgumentList $quoted -WorkingDirectory $root -NoNewWindow -PassThru -RedirectStandardOutput "$logBase.log" -RedirectStandardError "$logBase.err"
  Write-Host "正在启动 3D 光影画室。服务日志在 $logs"
  $deadline = [DateTime]::UtcNow.AddSeconds(90)
  try {
    do {
      $probe = Test-Classroom
      if ($probe -eq "classroom-ok") { break }
      if ($probe -eq "other-data-dir") { Stop-ForOccupiedPort $probe }
      if ($service.HasExited) { throw "服务提前退出，请查看 $logBase.err 后重试。" }
      Start-Sleep -Milliseconds 300
    } while ([DateTime]::UtcNow -lt $deadline)
    if ($probe -ne "classroom-ok") { throw "课堂在 90 秒内未就绪。请检查 $logBase.err 或重新解压。" }
    Show-Classroom $target
    Write-Host "3D 光影画室已打开：$target"
    Write-Host "请保留此窗口。关闭窗口或按 Ctrl+C 可结束课堂。"
    Write-Host "找不到 Blender 时，在网页「准备工具」里选择 Blender 4.5 的 blender.exe。"
    # Keep the launcher attached to the service console so the student can close both together.
    while (-not $service.WaitForExit(500)) {}
    if ($service.ExitCode -ne 0) { throw "服务已退出，请查看 $logBase.err。" }
  } finally {
    if (-not $service.HasExited) { $service.Kill(); $service.WaitForExit() }
  }
} catch {
  Write-Host "启动课堂遇到问题：$($_.Exception.Message)" -ForegroundColor Red
  Write-Host "请把本目录完整路径与本窗口截图发给老师。" -ForegroundColor Red
  exit 1
}
