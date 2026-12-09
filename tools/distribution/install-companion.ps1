$ErrorActionPreference = "Stop"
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
                $entry.Extension -eq ".cmd") {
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
if ((Test-Path -LiteralPath (Join-Path $portable "blender.exe") -PathType Leaf) -and
    -not (Test-Path -LiteralPath (Join-Path $installRoot "blender"))) {
    Copy-Item -LiteralPath $portable -Destination $installRoot -Recurse
}

$launch = Join-Path $target "tools\launch-companion.ps1"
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
& $launch
