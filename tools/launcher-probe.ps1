param(
  [int]$Port = 47821
)

# Identity check before reusing a running classroom (P0-26).
# "Port is listening" alone is not enough: if another program owns 47821, the launcher
# would send the teacher to a stranger's page. We ask the classroom itself: can it open
# a browser session, can it read /status, and does it know capture_view?
# Output is exactly one of: free / classroom-ok / old-classroom / other-service.
#
# Keep this file ASCII-only: Windows PowerShell 5.1 reads BOM-less scripts as ANSI,
# and a Chinese comment would break parsing on a GBK machine.

$ErrorActionPreference = "Stop"
# The launcher captures stdout with for /f: silence the progress bar, or the last
# captured line would be "reading web response" instead of our answer.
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

# 3. Is it this build? Read /status once and look for capture_view.
$statusParams = @{
  UseBasicParsing = $true
  TimeoutSec      = 4
  Uri             = "$base/local-blender/v1/status"
  Headers         = @{ Origin = $base }
  WebSession      = $web
}
$status = $null
try {
  $status = Invoke-WebRequest @statusParams
} catch {
  Finish "old-classroom"
}

$body = $null
try {
  $body = $status.Content | ConvertFrom-Json
} catch {
  Finish "old-classroom"
}

# capture_view exists on every current build; older builds would stall the lesson.
if ($hello.protocolVersion -eq "0.2") {
  if ($body.commands -contains "capture_view") { Finish "classroom-ok" }
}
Finish "old-classroom"
