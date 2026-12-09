$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$parent = Split-Path -Parent $root
$installRoot = if ($env:SKETCH_COMPANION_HOME) { $env:SKETCH_COMPANION_HOME }
    elseif ((Split-Path -Leaf $parent) -eq "versions") { Split-Path -Parent $parent }
    else { Join-Path $env:LOCALAPPDATA "Sketch\Companion" }
$installRoot = [IO.Path]::GetFullPath($installRoot)
$env:SKETCH_COMPANION_HOME = $installRoot
[IO.Directory]::CreateDirectory($installRoot) | Out-Null

$port = if ($env:SKETCH_COMPANION_PORT) { [int]$env:SKETCH_COMPANION_PORT } else { 47821 }
if ($port -lt 1 -or $port -gt 65535 -or $port -in @(47844, 47846)) { throw "本机助手端口无效。" }
$statePath = Join-Path $installRoot "process-$port.json"
$node = Join-Path $root "runtime\node.exe"
$main = Join-Path $root "app\connector\main.ts"
$manifest = Get-Content (Join-Path $root "产物清单.json") -Raw -Encoding UTF8 | ConvertFrom-Json
$mutex = New-Object System.Threading.Mutex($false, "Local\SketchClassroomCompanion-$port")

function Test-OwnProcess($record) {
    if (-not $record -or $record.pid -le 0) { return $null }
    $running = Get-Process -Id $record.pid -ErrorAction SilentlyContinue
    if ($running -and $running.Path -eq $record.node -and $running.StartTime.Ticks.ToString() -eq $record.started) {
        return $running
    }
    return $null
}

function Test-PortAvailable {
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $port)
    $listener.ExclusiveAddressUse = $true
    try { $listener.Start(); return $true }
    catch [Net.Sockets.SocketException] { return $false }
    finally { $listener.Stop() }
}

$locked = $false
try {
    try { $locked = $mutex.WaitOne(90000) }
    catch [System.Threading.AbandonedMutexException] { $locked = $true }
    if (-not $locked) { throw "本机助手正在启动，请稍后再试。" }

    $record = $null
    if (Test-Path -LiteralPath $statePath) {
        try { $record = Get-Content -LiteralPath $statePath -Raw | ConvertFrom-Json }
        catch { Write-Warning "本机助手进程记录不可读。" }
    }
    $previous = Test-OwnProcess $record
    if ($previous) {
        if ($record.build -eq $manifest.packageBuild) { return }
        $versions = (Join-Path $installRoot "versions") + "\"
        if (-not $previous.Path.StartsWith($versions, [StringComparison]::OrdinalIgnoreCase)) {
            throw "端口 $port 正由另一份助手使用，请关闭那份助手后重试。"
        }
        Stop-Process -InputObject $previous
        $previous.WaitForExit(5000) | Out-Null
    }
    if (-not (Test-PortAvailable)) { throw "端口 $port 已被其他程序占用，请关闭该程序后重试。" }

    $log = Join-Path $installRoot "connector-$port.log"
    $errorLog = Join-Path $installRoot "connector-$port.error.log"
    $arguments = @(
        ('"{0}"' -f $main),
        "--port", $port,
        "--web", ('"{0}"' -f (Join-Path $root "app\web")),
        "--updates", ('"{0}"' -f (Join-Path $root "extension")),
        "--templates", ('"{0}"' -f (Join-Path $root "app\templates")),
        "--package-build", $manifest.packageBuild
    )
    $start = @{
        FilePath = $node; ArgumentList = $arguments; WorkingDirectory = $root
        WindowStyle = "Hidden"; RedirectStandardOutput = $log; RedirectStandardError = $errorLog; PassThru = $true
    }
    $process = Start-Process @start
    # main.ts writes this line only after it binds the port and announces the endpoint.
    for ($attempt = 0; $attempt -lt 200; $attempt++) {
        if ($process.HasExited) { throw "本机助手未能启动。请查看 $errorLog" }
        if (Select-String -LiteralPath $log -Pattern "http://127.0.0.1:$port/local-blender/v1" -SimpleMatch -Quiet) {
            @{
                pid = $process.Id; node = $node; started = $process.StartTime.Ticks.ToString()
                build = $manifest.packageBuild
            } | ConvertTo-Json | Set-Content -LiteralPath $statePath -Encoding UTF8
            return
        }
        Start-Sleep -Milliseconds 250
    }
    if (-not $process.HasExited) { Stop-Process -InputObject $process }
    throw "等待本机助手启动超时。请查看 $errorLog"
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
