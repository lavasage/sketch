param(
  [int]$Port = 47821,
  [Parameter(Mandatory = $true)][ValidatePattern('^[a-f0-9]{64}$')][string]$PackageBuild,
  [Parameter(Mandatory = $true)][string]$DataDir
)

# Identity check before reusing a running classroom (P0-26).
# "Port is listening" alone is not enough: if another program owns 47821, the launcher
# would send the teacher to the wrong page. Check both build ID and data directory.
# Output: free / classroom-ok / old-classroom / other-data-dir / other-service.
#
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI,
# and a Chinese comment would break parsing on a GBK machine.

$ErrorActionPreference = "Stop"
# Keep web request progress out of the probe result.
$ProgressPreference = "SilentlyContinue"
$base = "http://127.0.0.1:$Port"

function Finish([string]$text) {
  Write-Output $text
  exit 0
}

# 1. Is anything listening at all?
$client = New-Object System.Net.Sockets.TcpClient
try {
  $connecting = $client.ConnectAsync("127.0.0.1", $Port)
  $opened = $connecting.Wait(1500)
  if ((-not $opened) -or (-not $client.Connected)) { Finish "free" }
} catch {
  Finish "free"
} finally {
  if ($null -ne $client) { $client.Close() }
}

# 2. Is it a classroom? /browser/session only exists on the classroom connector.
$sessionParams = @{
  UseBasicParsing = $true
  TimeoutSec      = 4
  Method          = "Post"
  Uri             = "$base/local-blender/v1/browser/session"
  Body            = "{}"
  ContentType     = "application/json"
  Headers         = @{ Origin = $base }
  SessionVariable = "web"
}
$session = $null
try {
  $session = Invoke-WebRequest @sessionParams
} catch {
  Finish "other-service"
}

$hello = $null
try {
  $hello = $session.Content | ConvertFrom-Json
} catch {
  Finish "other-service"
}
if ($null -eq $hello.protocolVersion) { Finish "other-service" }

# 3. Compare the packaged build, including the web, connector, templates, and extension.
if ($hello.protocolVersion -ne "0.2" -or $session.Headers["X-Sketch-Package-Build"] -cne $PackageBuild) {
  Finish "old-classroom"
}

try {
  $running = [IO.Path]::GetFullPath($hello.dataDir).TrimEnd('\', '/')
  $expected = [IO.Path]::GetFullPath($DataDir).TrimEnd('\', '/')
  if ([string]::Equals($running, $expected, [StringComparison]::OrdinalIgnoreCase)) {
    Finish "classroom-ok"
  }
} catch {
  # A classroom without usable directory identity cannot be reused.
}
Finish "other-data-dir"
