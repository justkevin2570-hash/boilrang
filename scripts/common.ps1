# 설치·업데이트·백업·되살리기·제거가 함께 쓰는 값과 도움 함수.  . (Join-Path $PSScriptRoot "common.ps1") 로 불러 쓴다.
# Windows PowerShell 5.1(학교 PC 기본)에서 돌아가야 한다: ?? · 삼항 연산자 · && 는 쓰지 않는다.
#
# 자리
#   C:\Boilrang       프로그램(이 폴더의 위). 업데이트 때 통째로 바꿔 끼운다
#   C:\BoilrangData   자료: store.json(업무 목록·기록) · admin.json · uploads\ · config.json(학교 설정) · backups\ · logs\
#     (다른 곳을 쓰려면 시스템 환경 변수 BOILRANG_DATA 에 폴더를 적는다)

# 업데이트는 임시 폴더로 옮겨 실행하므로, 그때는 설치 폴더를 $global:WtRoot 로 받는다
$Root = if ($global:WtRoot) { $global:WtRoot } else { Split-Path -Parent $PSScriptRoot }
$DefaultRoot = "C:\Boilrang"
$RepoSlug = "justkevin2570-hash/boilrang"
$DownloadBase = "https://github.com/$RepoSlug/releases/latest/download"
$ServerTask = "boilrang server"
$BackupTask = "boilrang backup"
$FirewallRule = "boilrang http"
$DataDir = if ($env:BOILRANG_DATA) { $env:BOILRANG_DATA } else { "C:\BoilrangData" }
$BackupDir = Join-Path $DataDir "backups"
$LogDir = Join-Path $DataDir "logs"
$NodeFile = Join-Path $DataDir "node-path.txt"
$ShortcutOpen = "보일랑.url"
$ShortcutAdmin = "보일랑 관리.url"
$ShortcutUpdate = "보일랑 업데이트.lnk"

function Say([string]$msg, [string]$color = "White") { Write-Host $msg -ForegroundColor $color }

function Read-JsonFile([string]$file) {
  if (-not (Test-Path -LiteralPath $file)) { return $null }
  try { return ([IO.File]::ReadAllText($file, [Text.Encoding]::UTF8).TrimStart([char]0xFEFF) | ConvertFrom-Json) } catch { return $null }
}

# 포트: 학교 설정(자료 폴더 config.json) > 프로그램 기본(server\config.json) > 8080
function Get-Port {
  foreach ($f in @((Join-Path $DataDir "config.json"), (Join-Path $Root "server\config.json"))) {
    $c = Read-JsonFile $f
    if ($c -and $c.port -and [int]$c.port -gt 0) { return [int]$c.port }
  }
  return 8080
}
$Port = Get-Port
$Url = "http://localhost:$Port"

# 방화벽: 로그인 없는 앱이라 같은 서브넷(교내망)의 PC 만 들어오게 연다.
# 선생님 PC 가 다른 서브넷에 있는 학교는 자료 폴더 config.json 에 "allowOtherSubnets": true 를 넣고 설치(또는 업데이트)를 다시 한다.
# 학교 PC 는 네트워크가 '공용'으로 잡힌 경우가 많아 프로필은 모두 연다(범위는 주소로 좁힌다). 넓게 열었으면 $true 를 돌려준다.
function Set-AppFirewall {
  $c = Read-JsonFile (Join-Path $DataDir "config.json")
  $wide = [bool]($c -and $c.allowOtherSubnets -eq $true)
  $remote = if ($wide) { "Any" } else { "LocalSubnet" }
  Remove-NetFirewallRule -DisplayName $FirewallRule -ErrorAction SilentlyContinue
  New-NetFirewallRule -DisplayName $FirewallRule -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Domain,Private,Public -RemoteAddress $remote | Out-Null
  return $wide
}

function Read-Version([string]$dir = $Root) {
  $v = Read-JsonFile (Join-Path $dir "version.json")
  if ($v) { return $v }
  return [pscustomobject]@{ version = "알 수 없음"; commit = "" }
}

function Test-IsAdmin {
  ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
}

# 관리자 권한이 아니면 같은 스크립트를 관리자 권한으로 다시 열고 이 창은 끝낸다
function Restart-AsAdmin([string]$scriptPath, [string[]]$extraArgs = @()) {
  if (Test-IsAdmin) { return }
  $a = @("-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "`"$scriptPath`"") + @($extraArgs | Where-Object { $_ })
  Start-Process powershell.exe -Verb RunAs -ArgumentList ($a -join " ")
  [Environment]::Exit(0)
}

# -Yes(무인 실행, 시험용)이면 묻지도 기다리지도 않는다
function Wait-Enter { if (-not $global:WtYes) { Read-Host "Enter를 누르면 창이 닫힙니다" | Out-Null } }
function Close-Done([int]$seconds = 5) { if (-not $global:WtYes) { Say "${seconds}초 뒤 이 창은 저절로 닫힙니다." Gray; Start-Sleep -Seconds $seconds }; exit 0 }
function Close-Failed([string]$msg) { if ($msg) { Say $msg Red }; Wait-Enter; exit 1 }

function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}

# node.exe: 설치 때 적어 둔 자리 > PATH > 기본 설치 자리
function Find-Node {
  if (Test-Path -LiteralPath $NodeFile) {
    $p = ([IO.File]::ReadAllText($NodeFile)).Trim()
    if ($p -and (Test-Path -LiteralPath $p)) { return $p }
  }
  $c = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($c) { return $c.Source }
  foreach ($p in @("$env:ProgramFiles\nodejs\node.exe", "${env:ProgramFiles(x86)}\nodejs\node.exe")) { if ($p -and (Test-Path -LiteralPath $p)) { return $p } }
  return $null
}
function Get-NodeMajor {
  $n = Find-Node
  if (-not $n) { return 0 }
  try { return [int](((& $n --version) -replace '^v', '').Split(".")[0]) } catch { return 0 }
}

function Enable-Tls12 { [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12 }
# 파일 하나 받기(진행 막대를 끄지 않으면 PowerShell 5.1 은 몇 배 느려진다)
function Save-Url([string]$url, [string]$file, [int]$timeout = 120) {
  Enable-Tls12
  $old = $ProgressPreference
  $ProgressPreference = "SilentlyContinue"
  try { Invoke-WebRequest -Uri $url -OutFile $file -UseBasicParsing -TimeoutSec $timeout } finally { $ProgressPreference = $old }
}

# 이미 설치된 프로그램 폴더(작업 스케줄러에 등록된 run-server.ps1 의 위 폴더). 없으면 $null
function Get-InstalledFolder {
  $t = Get-ScheduledTask -TaskName $ServerTask -ErrorAction SilentlyContinue
  if (-not $t) { return $null }
  $m = [regex]::Match("$($t.Actions[0].Arguments)", '-File\s+"([^"]+)"')
  if (-not $m.Success) { return $null }
  return Split-Path -Parent (Split-Path -Parent $m.Groups[1].Value)
}

function Stop-AppServer {
  Stop-ScheduledTask -TaskName $ServerTask -ErrorAction SilentlyContinue
  $server = Join-Path $Root "server\server.js"
  $mine = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
    $_.CommandLine -and (($_.Name -eq "node.exe" -and $_.CommandLine -like "*$server*") -or ($_.Name -eq "powershell.exe" -and $_.CommandLine -like "*run-server.ps1*"))
  }
  foreach ($p in $mine) { if ($p.ProcessId -ne $PID) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue } }
  for ($i = 0; $i -lt 30; $i++) {
    if (-not (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue)) { return }
    Start-Sleep -Milliseconds 500
  }
}
function Start-AppServer { Start-ScheduledTask -TaskName $ServerTask }

function Test-AppUp([string]$base = $Url) {
  try { return (Invoke-WebRequest -Uri "$base/api/config" -UseBasicParsing -TimeoutSec 5).StatusCode -eq 200 } catch { return $false }
}
function Wait-AppReady([int]$seconds = 60, [string]$base = $Url) {
  for ($i = 0; $i -lt $seconds; $i += 2) {
    if (Test-AppUp $base) { return $true }
    Start-Sleep -Seconds 2
  }
  return $false
}
function Show-ServerLog([int]$lines = 20) {
  foreach ($f in @("server-error.log", "server.log", "run-server.log")) {
    $p = Join-Path $LogDir $f
    if (Test-Path $p) { Say "--- $f ---" Gray; Get-Content $p -Tail $lines -Encoding UTF8 | ForEach-Object { Say "  $_" Gray } }
  }
}

function Register-ServerTask {
  $runner = Join-Path $Root "scripts\run-server.ps1"
  $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$runner`"" -WorkingDirectory $Root
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -DontStopOnIdleEnd `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -Priority 5
  $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $ServerTask -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description "보일랑 서버(http://localhost:$Port). PC 를 켜면 저절로 켜지고, 멈추면 다시 켠다. 기록: $LogDir" -Force | Out-Null
}

# 자동 백업: 매일 12시 반 · 17시 반(그 시간에 꺼져 있었으면 다음에 켤 때). 바뀐 것이 없으면 건너뛴다
function Register-BackupTask {
  $backup = Join-Path $Root "scripts\backup.ps1"
  $action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$backup`" -Auto" -WorkingDirectory $Root
  $triggers = @((New-ScheduledTaskTrigger -Daily -At "12:30"), (New-ScheduledTaskTrigger -Daily -At "17:30"))
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew
  $principal = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
  Register-ScheduledTask -TaskName $BackupTask -Action $action -Trigger $triggers -Settings $settings -Principal $principal `
    -Description "보일랑 자료 자동 백업($BackupDir). 매일 12:30 · 17:30, 바뀐 것이 있을 때만" -Force | Out-Null
}

# 이 PC 의 교내망 IPv4 주소들(기본 게이트웨이가 있고 켜져 있는 연결)
function Get-LanIps {
  try {
    @(Get-NetIPConfiguration -ErrorAction Stop | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq "Up" } | ForEach-Object { $_.IPv4Address.IPAddress })
  } catch { @() }
}

function Write-DesktopShortcuts {
  $desk = [Environment]::GetFolderPath("CommonDesktopDirectory")
  if (-not $desk) { $desk = [Environment]::GetFolderPath("Desktop") }
  # .url 은 ANSI(한국어 Windows 면 CP949)로 읽는다
  $icon = Join-Path $Root "favicon.ico"
  Set-Content -Path (Join-Path $desk $ShortcutOpen) -Value @("[InternetShortcut]", "URL=$Url/", "IconFile=$icon", "IconIndex=0") -Encoding Default
  Set-Content -Path (Join-Path $desk $ShortcutAdmin) -Value @("[InternetShortcut]", "URL=$Url/admin", "IconFile=$icon", "IconIndex=0") -Encoding Default
  # WScript.Shell 은 한글 파일 이름을 ??? 로 바꿔 저장하지 못할 때가 있어, 영문 이름으로 저장한 뒤 이름을 바꾼다
  $tmp = Join-Path $desk "boilrang-update-$PID.lnk"
  try {
    $sh = New-Object -ComObject WScript.Shell
    $lnk = $sh.CreateShortcut($tmp)
    $lnk.TargetPath = "powershell.exe"
    $lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -File `"$(Join-Path $Root "scripts\update.ps1")`""
    $lnk.WorkingDirectory = $Root
    $lnk.Save()
    Move-Item -LiteralPath $tmp -Destination (Join-Path $desk $ShortcutUpdate) -Force
  } catch {
    Remove-Item -LiteralPath $tmp -Force -ErrorAction SilentlyContinue
    Write-Host "  업데이트 바로가기를 만들지 못했습니다: $($_.Exception.Message)" -ForegroundColor Yellow
    Write-Host "  업데이트는 $(Join-Path $Root "scripts\update.ps1") 을 실행하면 됩니다." -ForegroundColor Yellow
  }
}
function Remove-DesktopShortcuts {
  foreach ($d in @([Environment]::GetFolderPath("CommonDesktopDirectory"), [Environment]::GetFolderPath("Desktop"))) {
    if (-not $d) { continue }
    foreach ($n in @($ShortcutOpen, $ShortcutAdmin, $ShortcutUpdate)) { Remove-Item -LiteralPath (Join-Path $d $n) -Force -ErrorAction SilentlyContinue }
  }
}

function Invoke-Retry([scriptblock]$action, [string]$what, [int]$tries = 10) {
  for ($i = 1; $i -le $tries; $i++) {
    try { & $action; return } catch {
      if ($i -eq $tries) { throw "$what 하지 못했습니다(열어 둔 탐색기 창이나 파일을 닫고 다시 하세요): $($_.Exception.Message)" }
      Start-Sleep -Seconds 2
    }
  }
}

Add-Type -AssemblyName System.IO.Compression.FileSystem

# 자료 백업: store.json · admin.json · config.json · uploads\ 를 backups\boilrang-날짜-시각[-이름].zip 으로. 만든 ZIP 경로를 돌려준다
function Backup-Data([string]$label = "") {
  New-Item -ItemType Directory -Force $BackupDir | Out-Null
  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $name = "boilrang-$stamp"
  if ($label) { $name += "-$label" }
  $zip = Join-Path $BackupDir "$name.zip"
  $stage = Join-Path $env:TEMP "wt-backup-$stamp-$PID"
  New-Item -ItemType Directory -Force $stage | Out-Null
  try {
    foreach ($f in @("store.json", "admin.json", "config.json")) {
      $p = Join-Path $DataDir $f
      if (Test-Path -LiteralPath $p) { Copy-Item -LiteralPath $p (Join-Path $stage $f) }
    }
    $up = Join-Path $DataDir "uploads"
    if (Test-Path -LiteralPath $up) { Copy-Item -LiteralPath $up (Join-Path $stage "uploads") -Recurse }
    if (-not (Test-Path (Join-Path $stage "store.json"))) { throw "자료 파일(store.json)이 없습니다: $DataDir" }
    if (Test-Path -LiteralPath $zip) { Remove-Item -LiteralPath $zip -Force }
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip)
  } finally {
    Remove-Item -LiteralPath $stage -Recurse -Force -ErrorAction SilentlyContinue
  }
  # 다시 열어 store.json 이 온전한지 확인한다
  $z = [IO.Compression.ZipFile]::OpenRead($zip)
  try {
    $e = $z.GetEntry("store.json")
    if (-not $e -or $e.Length -lt 2) { throw "백업 파일이 온전하지 않습니다: $zip" }
  } finally { $z.Dispose() }
  return $zip
}

# 오래된 백업 정리: 가장 최근 20개는 모두 · 30일 안은 하루 하나 · 그 전은 달마다 하나
function Remove-OldBackups {
  $files = @(Get-ChildItem -LiteralPath $BackupDir -Filter "boilrang-*.zip" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending)
  $seen = @{}
  $i = 0
  foreach ($f in $files) {
    $i++
    $age = ((Get-Date) - $f.LastWriteTime).TotalDays
    $key = if ($age -le 30) { "d" + $f.LastWriteTime.ToString("yyyyMMdd") } else { "m" + $f.LastWriteTime.ToString("yyyyMM") }
    if ($i -le 20 -or -not $seen.ContainsKey($key)) { $seen[$key] = $true; continue }
    Remove-Item -LiteralPath $f.FullName -Force -ErrorAction SilentlyContinue
  }
}

# 백업 ZIP 의 내용으로 자료 폴더를 되돌린다. 지금 자료는 backups\before-restore-… 에 옮겨 둔다(서버는 멈춘 뒤 부른다)
function Restore-Data([string]$zip, [switch]$JsonOnly) {
  $keep = Join-Path $BackupDir ("before-restore-" + (Get-Date -Format "yyyyMMdd-HHmmss"))
  New-Item -ItemType Directory -Force $keep | Out-Null
  $names = @("store.json", "admin.json", "config.json")
  if (-not $JsonOnly) { $names += "uploads" }
  foreach ($n in $names) {
    $p = Join-Path $DataDir $n
    if (Test-Path -LiteralPath $p) { Move-Item -LiteralPath $p (Join-Path $keep $n) -Force }
  }
  $tmp = Join-Path $env:TEMP ("wt-restore-" + [guid]::NewGuid().ToString("N"))
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, $tmp)
  try {
    foreach ($n in $names) {
      $p = Join-Path $tmp $n
      if (Test-Path -LiteralPath $p) { Move-Item -LiteralPath $p (Join-Path $DataDir $n) -Force }
    }
  } finally { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue }
  return $keep
}
