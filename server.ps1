# Survey Showdown - local game server for Windows PowerShell 5.1+ (no installs needed)
# ---------------------------------------------------------------------------------
# Last-resort fallback used by "START GAME.bat" when neither Node.js nor Python is
# installed. Single-threaded, so it only supports the polling protocol
# (/api/poll + /api/send); the web pages switch to polling automatically.
#
#   powershell -ExecutionPolicy Bypass -File server.ps1 [-Port 8090] [-Open]

param([int]$Port = 8090, [switch]$Open)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppDir = Join-Path $Root 'app'
$DataDir = Join-Path $Root '.runtime'
$Utf8 = New-Object System.Text.UTF8Encoding($false)

# ---------- host key ----------
if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Path $DataDir | Out-Null }
$KeyFile = Join-Path $DataDir 'host-key.txt'
$Key = $null
if (Test-Path $KeyFile) {
    $k = (Get-Content $KeyFile -Raw).Trim()
    if ($k -match '^[a-z0-9]{6,12}$') { $Key = $k }
}
if (-not $Key) {
    $Key = -join ((1..6) | ForEach-Object { '0123456789abcdef'[(Get-Random -Maximum 16)] })
    [System.IO.File]::WriteAllText($KeyFile, $Key, $Utf8)
}

# ---------- LAN addresses ----------
function Get-LanAddresses {
    $list = @()
    try {
        $list = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction Stop |
            Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and
                           $_.InterfaceAlias -notmatch 'vEthernet|VirtualBox|VMware|Loopback|WSL|Bluetooth|Hyper-V' } |
            Sort-Object @{ Expression = { if ($_.InterfaceAlias -match 'Wi-?Fi|WLAN|Wireless') { 0 } else { 1 } } } |
            ForEach-Object { $_.IPAddress }
    } catch {
        $list = [System.Net.Dns]::GetHostAddresses([System.Net.Dns]::GetHostName()) |
            Where-Object { $_.AddressFamily -eq 'InterNetwork' -and $_.ToString() -notlike '127.*' } |
            ForEach-Object { $_.ToString() }
    }
    return @($list)
}
$Lan = @(Get-LanAddresses)   # @() keeps a one-address list a list (else $Lan[0] is its first character)
$OwnAddresses = @('127.0.0.1', '::1') + $Lan

# ---------- relay state ----------
$script:Seq = 0
$script:Backlog = New-Object System.Collections.ArrayList
$script:LastState = $null
$script:Pollers = @{}

function Add-Message([string[]]$Roles, [string]$Raw) {
    $script:Seq++
    [void]$script:Backlog.Add([pscustomobject]@{ Seq = $script:Seq; Roles = $Roles; Raw = $Raw })
    while ($script:Backlog.Count -gt 400) { $script:Backlog.RemoveAt(0) }
}
function Get-Presence {
    $c = @{ display = 0; host = 0; buzzer = 0 }
    $now = [DateTime]::UtcNow
    foreach ($p in @($script:Pollers.Values)) {
        if (($now - $p.Seen).TotalSeconds -lt 6) { $c[$p.Role]++ }
    }
    return '{"display":' + $c.display + ',"host":' + $c.host + ',"buzzer":' + $c.buzzer + '}'
}
function Test-Authorised([string]$Role, [string]$K, [string]$Remote) {
    if (@('display', 'host', 'buzzer') -notcontains $Role) { return $false }
    if ($K -eq $Key) { return $true }
    return ($Role -eq 'display' -and $OwnAddresses -contains $Remote)
}

$Mime = @{
    '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'
    '.json' = 'application/json; charset=utf-8'; '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon'
    '.woff2' = 'font/woff2'; '.mp3' = 'audio/mpeg'; '.mp4' = 'video/mp4'; '.wav' = 'audio/wav'; '.txt' = 'text/plain; charset=utf-8'
}
$Routes = @{ '/' = '/index.html'; '/host' = '/host.html'; '/buzz' = '/buzz.html'; '/editor' = '/editor.html' }

function Send-Response($Stream, [int]$Code, [string]$Type, [byte[]]$Body) {
    $status = @{ 200 = 'OK'; 204 = 'No Content'; 400 = 'Bad Request'; 403 = 'Forbidden'; 404 = 'Not Found'; 405 = 'Method Not Allowed' }[$Code]
    $head = "HTTP/1.1 $Code $status`r`nContent-Type: $Type`r`nContent-Length: $($Body.Length)`r`nCache-Control: no-store`r`nConnection: close`r`n`r`n"
    $hb = $Utf8.GetBytes($head)
    $Stream.Write($hb, 0, $hb.Length)
    if ($Body.Length -gt 0) { $Stream.Write($Body, 0, $Body.Length) }
    $Stream.Flush()
}
function Send-Json($Stream, [int]$Code, [string]$Json) { Send-Response $Stream $Code 'application/json; charset=utf-8' $Utf8.GetBytes($Json) }

function Read-Request($Stream) {
    # read headers byte-by-byte until CRLFCRLF, then exactly Content-Length body bytes
    $buf = New-Object System.Collections.Generic.List[byte]
    $deadline = [DateTime]::UtcNow.AddSeconds(5)
    while ($true) {
        $b = $Stream.ReadByte()
        if ($b -lt 0) { return $null }
        $buf.Add([byte]$b)
        $n = $buf.Count
        if ($n -ge 4 -and $buf[$n - 4] -eq 13 -and $buf[$n - 3] -eq 10 -and $buf[$n - 2] -eq 13 -and $buf[$n - 1] -eq 10) { break }
        if ($n -gt 65536 -or [DateTime]::UtcNow -gt $deadline) { return $null }
    }
    $headerText = $Utf8.GetString($buf.ToArray())
    $lines = $headerText -split "`r`n"
    $parts = $lines[0] -split ' '
    $len = 0
    foreach ($l in $lines) { if ($l -match '^Content-Length:\s*(\d+)') { $len = [int]$Matches[1] } }
    $body = ''
    if ($len -gt 0) {
        $bytes = New-Object byte[] $len
        $read = 0
        while ($read -lt $len) {
            $r = $Stream.Read($bytes, $read, $len - $read)
            if ($r -le 0) { break }
            $read += $r
        }
        $body = $Utf8.GetString($bytes, 0, $read)
    }
    return @{ Method = $parts[0]; Target = $parts[1]; Body = $body }
}

function Get-Query([string]$Target) {
    $q = @{}
    $i = $Target.IndexOf('?')
    if ($i -ge 0) {
        foreach ($pair in $Target.Substring($i + 1) -split '&') {
            $kv = $pair -split '=', 2
            if ($kv.Count -eq 2) { $q[[Uri]::UnescapeDataString($kv[0])] = [Uri]::UnescapeDataString($kv[1].Replace('+', ' ')) }
        }
    }
    return $q
}

function Handle-Client($Client) {
    $stream = $Client.GetStream()
    $stream.ReadTimeout = 5000
    $remote = $Client.Client.RemoteEndPoint.Address.ToString() -replace '^::ffff:', ''
    $req = Read-Request $stream
    if (-not $req) { return }
    $target = $req.Target
    $path = ($target -split '\?')[0]
    $q = Get-Query $target

    if ($path -eq '/api/info') {
        $local = $OwnAddresses -contains $remote
        $addrJson = ($Lan | ForEach-Object { '{"name":"lan","address":"' + $_ + '"}' }) -join ','
        $urls = ''
        if ($local) { $urls = ($Lan | ForEach-Object { '"http://' + $_ + ':' + $Port + '/host?k=' + $Key + '"' }) -join ',' }
        $keyJson = 'null'
        if ($local) { $keyJson = '"' + $Key + '"' }
        Send-Json $stream 200 ('{"server":"powershell","port":' + $Port + ',"key":' + $keyJson + ',"addresses":[' + $addrJson + '],"hostUrls":[' + $urls + ']}')
        return
    }
    if ($path -eq '/api/stream') { Send-Json $stream 404 '{"error":"use polling"}'; return }
    if ($path -eq '/api/poll') {
        if (-not (Test-Authorised $q['role'] $q['k'] $remote)) { Send-Json $stream 403 '{"error":"bad key"}'; return }
        $id = $q['id']; if (-not $id) { $id = 'anon' }
        $script:Pollers[$id] = @{ Role = $q['role']; Seen = [DateTime]::UtcNow }
        $since = -1
        if ($q['since']) { $since = [int]$q['since'] }
        $msgs = @()
        if ($since -lt 0) {
            if ($q['role'] -ne 'display' -and $script:LastState) { $msgs = @($script:LastState) }
        } else {
            foreach ($m in $script:Backlog) { if ($m.Seq -gt $since -and $m.Roles -contains $q['role']) { $msgs += $m.Raw } }
        }
        Send-Json $stream 200 ('{"seq":' + $script:Seq + ',"msgs":[' + ($msgs -join ',') + '],"presence":' + (Get-Presence) + '}')
        return
    }
    if ($path -eq '/api/send') {
        if ($req.Method -ne 'POST') { Send-Json $stream 405 '{"error":"POST only"}'; return }
        $role = $q['role']
        if (-not (Test-Authorised $role $q['k'] $remote)) { Send-Json $stream 403 '{"error":"bad key"}'; return }
        $raw = $req.Body.Trim()
        if (-not $raw.StartsWith('{')) { Send-Json $stream 400 '{"error":"bad body"}'; return }
        if ($role -eq 'display') {
            if ($raw -match '^\{\s*"type"\s*:\s*"state"') { $script:LastState = $raw }
            Add-Message @('host', 'buzzer') $raw
        } else {
            $stamped = '{"serverTime":' + [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() + ',' + $raw.Substring(1)
            Add-Message @('display') $stamped
        }
        Send-Json $stream 200 ('{"ok":true,"seq":' + $script:Seq + '}')
        return
    }
    if ($path -eq '/api/custom') {
        # family questions saved to a file so they survive browser resets
        $customFile = Join-Path $DataDir 'custom-questions.json'
        if ($req.Method -eq 'POST') {
            if (-not (Test-Authorised 'display' $q['k'] $remote)) { Send-Json $stream 403 '{"error":"not allowed"}'; return }
            $raw = $req.Body.Trim()
            if (-not $raw.StartsWith('[')) { Send-Json $stream 400 '{"error":"expected a list"}'; return }
            [System.IO.File]::WriteAllText($customFile, $raw, $Utf8)
            Send-Json $stream 200 '{"ok":true}'
        } else {
            $txt = '[]'
            if (Test-Path $customFile) { $txt = [System.IO.File]::ReadAllText($customFile, $Utf8).Trim() }
            if (-not $txt.StartsWith('[')) { $txt = '[]' }
            Send-Json $stream 200 $txt
        }
        return
    }

    if ($path -eq '/api/history') {
        # played questions + finished games, so questions don't repeat across browsers
        $historyFile = Join-Path $DataDir 'history.json'
        if ($req.Method -eq 'POST') {
            if (-not (Test-Authorised 'display' $q['k'] $remote)) { Send-Json $stream 403 '{"error":"not allowed"}'; return }
            $raw = $req.Body.Trim()
            if (-not $raw.StartsWith('{')) { Send-Json $stream 400 '{"error":"expected an object"}'; return }
            [System.IO.File]::WriteAllText($historyFile, $raw, $Utf8)
            Send-Json $stream 200 '{"ok":true}'
        } else {
            $txt = '{}'
            if (Test-Path $historyFile) { $txt = [System.IO.File]::ReadAllText($historyFile, $Utf8).Trim() }
            if (-not $txt.StartsWith('{')) { $txt = '{}' }
            Send-Json $stream 200 $txt
        }
        return
    }

    # ---- static files
    $rel = $Routes[$path]
    if (-not $rel) { $rel = [Uri]::UnescapeDataString($path) }
    $full = [System.IO.Path]::GetFullPath((Join-Path $AppDir ($rel.TrimStart('/'))))
    if (-not $full.StartsWith($AppDir) -or -not (Test-Path $full -PathType Leaf)) {
        Send-Response $stream 404 'text/plain; charset=utf-8' $Utf8.GetBytes('Not found'); return
    }
    $ext = [System.IO.Path]::GetExtension($full).ToLower()
    $type = $Mime[$ext]; if (-not $type) { $type = 'application/octet-stream' }
    Send-Response $stream 200 $type ([System.IO.File]::ReadAllBytes($full))
}

# ---------- start ----------
$listener = $null
for ($p = $Port; $p -lt $Port + 20; $p++) {
    try {
        $listener = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Any, $p)
        $listener.Start()
        $Port = $p
        break
    } catch { $listener = $null }
}
if (-not $listener) { Write-Host 'Could not find a free port.'; exit 1 }

$line = '-' * 64
Write-Host ''
Write-Host "  $line"
Write-Host '   SURVEY SHOWDOWN  -  game server is running (PowerShell)'
Write-Host "  $line"
Write-Host "   TV board (this laptop):  http://localhost:$Port/"
if ($Lan.Count -gt 0) { Write-Host "   Phone host (same Wi-Fi): http://$($Lan[0]):$Port/host?k=$Key" }
Write-Host "  $line"
Write-Host '   Scan the QR code on the TV with your phone to become the host.'
Write-Host '   If Windows asks about the firewall, click "Allow".'
Write-Host '   Keep this window open while playing. Close it to stop the game.'
Write-Host "  $line"
Write-Host ''
if ($Open) {
    # Open the board as a normal tab in the default browser (sound starts after one click)
    Start-Process "http://localhost:$Port/"
}

while ($true) {
    $client = $listener.AcceptTcpClient()
    try { Handle-Client $client } catch { } finally { $client.Close() }
}
