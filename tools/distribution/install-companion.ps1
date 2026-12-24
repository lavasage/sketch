$ErrorActionPreference = "Stop"
Write-Host "正在准备 3D 光影画室本机助手，请稍候…"
$source = Split-Path -Parent $PSScriptRoot
$installRoot = if ($env:SKETCH_COMPANION_HOME) { $env:SKETCH_COMPANION_HOME } else {
    Join-Path $env:LOCALAPPDATA "Sketch\Companion"
}
$installRoot = [IO.Path]::GetFullPath($installRoot)
$env:SKETCH_COMPANION_HOME = $installRoot
$manifest = Get-Content (Join-Path $source "产物清单.json") -Raw -Encoding UTF8 | ConvertFrom-Json
if ($manifest.packageBuild -cnotmatch "^[a-f0-9]{64}$") { throw "本机助手产物清单无效。" }
$versions = Join-Path $installRoot "versions"
$target = Join-Path $versions $manifest.packageBuild
[IO.Directory]::CreateDirectory($versions) | Out-Null

if (-not (Test-Path -LiteralPath $target -PathType Container)) {
    $stage = Join-Path $versions (".installing-" + [Guid]::NewGuid().ToString("N"))
    [IO.Directory]::CreateDirectory($stage) | Out-Null
    try {
        foreach ($entry in Get-ChildItem -LiteralPath $source) {
            if ($entry.Name -in @("runtime", "app", "extension", "tools", "licenses", "产物清单.json") -or
                $entry.Name -eq "安装并启动助手.exe") {
                Copy-Item -LiteralPath $entry.FullName -Destination $stage -Recurse
            }
        }
        try { [IO.Directory]::Move($stage, $target) }
        catch [IO.IOException] {
            if (-not (Test-Path -LiteralPath $target -PathType Container)) { throw }
        }
    } finally {
        if ((Split-Path -Parent ([IO.Path]::GetFullPath($stage))) -eq $versions -and
            (Test-Path -LiteralPath $stage)) {
            Remove-Item -LiteralPath $stage -Recurse -Force
        }
    }
}

$portable = Join-Path $source "blender"
$installedBlender = Join-Path $installRoot "blender"
$installedExe = Join-Path $installedBlender "blender.exe"

function Find-HostBlender {
    $candidates = @(
        foreach ($base in @($env:ProgramFiles, $env:ProgramW6432, (Join-Path $env:LOCALAPPDATA "Programs"))) {
            if ($base) { Join-Path $base "Blender Foundation\Blender 4.5\blender.exe" }
        }
        Get-Command blender.exe -CommandType Application -All -ErrorAction SilentlyContinue |
            Select-Object -ExpandProperty Source
    )
    foreach ($candidate in ($candidates | Select-Object -Unique)) {
        if (-not (Test-Path -LiteralPath $candidate -PathType Leaf)) { continue }
        $probe = [Diagnostics.Process]::new()
        try {
            $probe.StartInfo.FileName = $candidate
            $probe.StartInfo.Arguments = "--version"
            $probe.StartInfo.UseShellExecute = $false
            $probe.StartInfo.CreateNoWindow = $true
            $probe.StartInfo.RedirectStandardOutput = $true
            $probe.StartInfo.RedirectStandardError = $true
            [void]$probe.Start()
            $output = $probe.StandardOutput.ReadToEndAsync()
            [void]$probe.StandardError.ReadToEndAsync()
            if (-not $probe.WaitForExit(5000)) { $probe.Kill(); continue }
            if ($probe.ExitCode -eq 0 -and $output.Wait(1000) -and $output.Result -cmatch '(?m)^Blender\s+4\.5\.') {
                return $candidate
            }
        } catch {
            continue
        } finally {
            $probe.Dispose()
        }
    }
}

function Expand-DownloadedBlender($download, $stage) {
    $urls = $download.urls
    $expected = $download.sha256
    if ($env:SKETCH_BLENDER_DOWNLOAD_URL) {
        $urls = $env:SKETCH_BLENDER_DOWNLOAD_URL -split ","
        if ($env:SKETCH_BLENDER_DOWNLOAD_SHA256) { $expected = $env:SKETCH_BLENDER_DOWNLOAD_SHA256 }
    }
    $failure = "自动下载 Blender 4.5 失败或文件校验未通过，请检查网络连接后重试安装。"
    if ($expected -notmatch '^[a-f0-9]{64}$') { throw $failure }
    Import-Module (Join-Path $PSHOME "Modules\Microsoft.PowerShell.Utility\Microsoft.PowerShell.Utility.psd1")

    $curl = Join-Path $env:SystemRoot "System32\curl.exe"
    $tar = Join-Path $env:SystemRoot "System32\tar.exe"
    if (-not (Test-Path -LiteralPath $curl -PathType Leaf) -or -not (Test-Path -LiteralPath $tar -PathType Leaf)) {
        throw "自动安装 Blender 需要 Windows 自带的 curl.exe 与 tar.exe。"
    }
    $tempZip = Join-Path $stage "blender.zip"
    $extractDir = Join-Path $stage "extract"
    [IO.Directory]::CreateDirectory($extractDir) | Out-Null
    Write-Host "未检测到 Blender 4.5，正在自动下载便携版 Blender 4.5.17（约 380 MB，请保持联网且勿关闭窗口）..."
    $verified = $false
    foreach ($url in $urls) {
        if ([string]::IsNullOrWhiteSpace($url)) { continue }
        & $curl -q -fL --retry 2 --connect-timeout 15 --progress-bar -o $tempZip -- $url.Trim() | Out-Host
        if ($LASTEXITCODE -eq 0 -and (Test-Path -LiteralPath $tempZip -PathType Leaf) -and
            (Microsoft.PowerShell.Utility\Get-FileHash -LiteralPath $tempZip -Algorithm SHA256).Hash -eq $expected) {
            $verified = $true
            break
        }
        if (Test-Path -LiteralPath $tempZip -PathType Leaf) { Remove-Item -LiteralPath $tempZip -Force }
    }
    if (-not $verified) { throw $failure }

    & $tar -xf $tempZip -C $extractDir | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Blender 解压失败，请重新运行安装器。" }
    $directories = @(Get-Item -LiteralPath $extractDir; Get-ChildItem -LiteralPath $extractDir -Directory -Force)
    foreach ($directory in $directories) {
        if ($directory.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
        $exe = Get-Item -LiteralPath (Join-Path $directory.FullName "blender.exe") -Force -ErrorAction SilentlyContinue
        if ($exe -and -not $exe.PSIsContainer -and -not ($exe.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            return $directory.FullName
        }
    }
    throw "Blender 解压后缺少可用的 blender.exe，请重新运行安装器。"
}

$bundled = Test-Path -LiteralPath (Join-Path $portable "blender.exe") -PathType Leaf
$download = $manifest.blenderDownload
$shouldDownload = -not $bundled -and $download -and $env:SKETCH_COMPANION_SKIP_BLENDER_DOWNLOAD -ne "1"
if ($shouldDownload -and -not (Test-Path -LiteralPath $installedExe -PathType Leaf) -and
    $env:SKETCH_DISABLE_HOST_BLENDER -ne "1") {
    $hostBlender = Find-HostBlender
    if ($hostBlender) {
        # The connector's default discovery does not search PATH.
        $env:BLENDER_EXE = $hostBlender
        Write-Host "已检测到本机 Blender 4.5，跳过下载，正在启动本机助手..."
        $shouldDownload = $false
    }
}

if (($bundled -or $shouldDownload) -and -not (Test-Path -LiteralPath $installedExe -PathType Leaf)) {
    $mutex = [Threading.Mutex]::new($false, "Local\SketchClassroomInstallBlender")
    $locked = $false
    try {
        $waitMs = if ($bundled) { 120000 } else { 900000 }
        try { $locked = $mutex.WaitOne($waitMs) }
        catch [Threading.AbandonedMutexException] { $locked = $true }
        if (-not $locked) {
            if ($bundled) { throw "内置 Blender 正在部署，请稍后重试。" }
            throw "Blender 正在部署，请稍后重试。"
        }

        if (-not (Test-Path -LiteralPath $installedExe -PathType Leaf)) {
            $blenderStage = Join-Path $installRoot (".installing-blender-" + [Guid]::NewGuid().ToString("N"))
            foreach ($path in @($installedBlender, $blenderStage)) {
                $parent = Split-Path -Parent ([IO.Path]::GetFullPath($path))
                if ($parent.TrimEnd('\', '/') -ne $installRoot.TrimEnd('\', '/')) {
                    throw "内置 Blender 安装路径无效。"
                }
            }
            try {
                $incomplete = Get-Item -LiteralPath $installedBlender -Force -ErrorAction SilentlyContinue
                if ($incomplete) {
                    if ($incomplete.Attributes -band [IO.FileAttributes]::ReparsePoint) {
                        throw "Blender 安装路径是链接，无法安全修复：$installedBlender"
                    }
                    if ($incomplete.PSIsContainer) { [IO.Directory]::Delete($installedBlender, $true) }
                    else { Remove-Item -LiteralPath $installedBlender -Force }
                }
                if ($bundled) {
                    Write-Host "正在部署内置 Blender 4.5，首次约需 20-40 秒，请勿关闭窗口..."
                    Copy-Item -LiteralPath $portable -Destination $blenderStage -Recurse -Force
                    if (-not (Test-Path -LiteralPath (Join-Path $blenderStage "blender.exe") -PathType Leaf)) {
                        throw "内置 Blender 拷贝不完整，请重新运行安装器。"
                    }
                    [IO.Directory]::Move($blenderStage, $installedBlender)
                    Write-Host "内置 Blender 4.5 已就绪，正在启动本机助手..."
                } else {
                    $extracted = Expand-DownloadedBlender $download $blenderStage
                    [IO.Directory]::Move($extracted, $installedBlender)
                    Write-Host "Blender 4.5.17 已就绪，正在启动本机助手..."
                }
            } finally {
                if (Test-Path -LiteralPath $blenderStage -PathType Container) {
                    [IO.Directory]::Delete($blenderStage, $true)
                }
            }
        }
    } finally {
        if ($locked) { $mutex.ReleaseMutex() }
        $mutex.Dispose()
    }
}

$launch = Join-Path $target "tools\launch-companion.ps1"
& $launch
# Publish the wake handler only after the new connector has bound its port.
if ($env:SKETCH_COMPANION_SKIP_PROTOCOL -ne "1") {
    $protocol = "HKCU:\Software\Classes\sketch-classroom"
    New-Item -Path $protocol -Force | Out-Null
    Set-Item -Path $protocol -Value "URL:Sketch Classroom"
    New-ItemProperty -Path $protocol -Name "URL Protocol" -Value "" -Force | Out-Null
    $command = Join-Path $protocol "shell\open\command"
    New-Item -Path $command -Force | Out-Null
    $powershell = Join-Path $PSHOME "powershell.exe"
    # Do not interpolate the incoming URL into a command.
    Set-Item -Path $command -Value ('"{0}" -NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File "{1}"' -f $powershell, $launch)
}
Write-Host "助手已在后台运行。请回到课程的「准备工具」页，点击「启动并连接 Blender」。" -ForegroundColor Green
