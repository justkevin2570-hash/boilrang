# 업데이트: 새 버전 받기 → 확인값 검사 → 따로 켜 보기(서버는 켜 둔 채) → 서버 멈추고 백업 → 바꿔 끼우기 → 다시 켜기.
#   새 버전이 열리지 않으면 예전 프로그램과 자료(백업)로 저절로 되돌린다. 자료(C:\BoilrangData)는 그대로 쓴다.
#   새 버전은 GitHub Releases 의 '내려받기'(boilrang.zip · version.json)에서 받는다. 이미 최신이면 아무것도 바꾸지 않는다(-Force: 그래도 다시).
#   인터넷이 안 되면: 새 버전 ZIP(boilrang.zip)을 '다운로드' 폴더에 넣고 실행하거나 -Zip <경로>.
# 실행: 바탕화면 '보일랑 업데이트' 더블클릭(관리자 권한 창에서 '예')
#   또는  powershell -ExecutionPolicy Bypass -File C:\Boilrang\scripts\update.ps1
# 프로그램 폴더를 통째로 바꿔 끼우므로, 이 스크립트는 임시 폴더로 옮겨 실행한다(-Staged).
param([string]$Zip, [switch]$Force, [switch]$Yes, [switch]$Staged, [string]$InstallRoot)
$ErrorActionPreference = "Stop"
if ($Yes) { $global:WtYes = $true }
if ($Staged) { $global:WtRoot = $InstallRoot }
. (Join-Path $PSScriptRoot "common.ps1")

if (-not $Staged) {
  $fwd = @()
  if ($Zip) { $fwd += @("-Zip", "`"$Zip`"") }
  if ($Force) { $fwd += "-Force" }
  if ($Yes) { $fwd += "-Yes" }
  Restart-AsAdmin $PSCommandPath $fwd
  $tmp = Join-Path $env:TEMP ("bl-update-" + (Get-Date -Format "yyyyMMddHHmmss"))
  Copy-Item -LiteralPath $PSScriptRoot $tmp -Recurse -Force
  Set-Location $env:TEMP
  & (Join-Path $tmp "update.ps1") -Staged -InstallRoot $Root -Zip $Zip -Force:$Force -Yes:$Yes
  $code = $LASTEXITCODE
  Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue
  exit $code
}

function Step([string]$msg) { Write-Host ""; Write-Host "▶ $msg" -ForegroundColor Cyan }
$mark = Join-Path $DataDir "updating.txt"
$new = "$Root.new"
$old = "$Root.old"
$work = Join-Path $env:TEMP ("bl-update-work-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force $work | Out-Null

Say "==============================================" Cyan
Say "  보일랑 업데이트" Cyan
Say "==============================================" Cyan
if (-not (Test-Path -LiteralPath (Join-Path $Root "server\server.js"))) { Close-Failed "보일랑이 설치된 폴더가 아닙니다: $Root" }
$cur = Read-Version $Root
Say "지금 버전: $($cur.version)"

# ── 1. 새 버전 받기 ──
Step "1. 새 버전 받기"
$pkg = $null
$want = $null
if ($Zip) {
  if (-not (Test-Path -LiteralPath $Zip)) { Close-Failed "ZIP 파일이 없습니다: $Zip" }
  $pkg = $Zip
  Say "  이 ZIP 으로 바꿉니다: $Zip"
} else {
  try {
    Save-Url "$DownloadBase/version.json" (Join-Path $work "version.json") 30
    $want = Read-JsonFile (Join-Path $work "version.json")
    if (-not $want -or -not $want.sha256) { throw "version.json 모양이 이상합니다" }
  } catch {
    Say "  GitHub 에서 새 버전 정보를 받지 못했습니다: $($_.Exception.Message)" Yellow
    $want = $null
  }
  if ($want) {
    Say "  새 버전: $($want.version)"
    if ($want.commit -and $want.commit -eq $cur.commit -and -not $Force) {
      Say ""
      Say "이미 최신 버전입니다. 바꾼 것이 없습니다." Green
      Close-Done 5
    }
    $pkg = Join-Path $work "boilrang.zip"
    try { Save-Url "$DownloadBase/boilrang.zip" $pkg 300 } catch { Close-Failed "새 버전을 받지 못했습니다: $($_.Exception.Message)" }
    $hash = (Get-FileHash -LiteralPath $pkg -Algorithm SHA256).Hash.ToLower()
    if ($hash -ne "$($want.sha256)".ToLower()) { Close-Failed "받은 파일의 확인값이 맞지 않습니다(받다가 끊겼을 수 있음). 잠시 뒤 다시 하세요. 아무것도 바꾸지 않았습니다." }
    Say "  받았습니다(확인값 일치)." Green
  } else {
    $dl = Join-Path ([Environment]::GetFolderPath("UserProfile")) "Downloads"
    $pick = Get-ChildItem -LiteralPath $dl -Filter "boilrang*.zip" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if (-not $pick) { Close-Failed "인터넷으로 받지 못했고 '다운로드' 폴더에 boilrang.zip 도 없습니다. 인터넷 연결을 확인하거나, 다른 PC 에서 받은 ZIP 을 '다운로드' 폴더에 넣고 다시 하세요." }
    $pkg = $pick.FullName
    Say "  '다운로드' 폴더의 ZIP 으로 바꿉니다: $pkg"
  }
}

# ── 2. 풀고 따로 켜 보기(지금 서버는 그대로) ──
Step "2. 새 버전 확인(지금 서버는 켜 둔 채)"
if (Test-Path -LiteralPath $new) { Invoke-Retry { Remove-Item -LiteralPath $new -Recurse -Force } "지난번에 남은 $new 를 지우지" }
$unz = Join-Path $work "unz"
try { [IO.Compression.ZipFile]::ExtractToDirectory($pkg, $unz) } catch { Close-Failed "ZIP 을 풀지 못했습니다: $($_.Exception.Message)" }
# ZIP 안에 폴더가 한 겹 더 있으면(예: GitHub 'Download ZIP') 그 안을 쓴다
$top = $unz
if (-not (Test-Path (Join-Path $top "server\server.js"))) {
  $one = @(Get-ChildItem -LiteralPath $unz -Directory)
  if ($one.Count -eq 1 -and (Test-Path (Join-Path $one[0].FullName "server\server.js"))) { $top = $one[0].FullName }
}
foreach ($f in @("server\server.js", "scripts\update.ps1", "scripts\run-server.ps1", "index.html")) {
  if (-not (Test-Path (Join-Path $top $f))) { Close-Failed "보일랑 ZIP 이 아닙니다($f 가 없음). 아무것도 바꾸지 않았습니다." }
}
Move-Item -LiteralPath $top $new
$nv = Read-Version $new
Say "  풀었습니다: $($nv.version)"
# 지금 자료를 복사해 다른 포트에서 새 버전을 켜 본다
$testData = Join-Path $work "data"
New-Item -ItemType Directory -Force $testData | Out-Null
foreach ($f in @("store.json", "admin.json", "config.json")) { $p = Join-Path $DataDir $f; if (Test-Path -LiteralPath $p) { Copy-Item -LiteralPath $p $testData } }
$testPort = 18000 + (Get-Random -Maximum 900)
$node = Find-Node
if (-not $node) { Close-Failed "Node.js 를 찾지 못했습니다. 설치.cmd 를 다시 실행하세요." }
$env:DATA_DIR = $testData
$env:PORT = "$testPort"
$t = Start-Process -FilePath $node -ArgumentList "`"$(Join-Path $new 'server\server.js')`"" -WorkingDirectory $new -WindowStyle Hidden -PassThru `
  -RedirectStandardOutput (Join-Path $work "test.log") -RedirectStandardError (Join-Path $work "test-error.log")
Remove-Item Env:DATA_DIR, Env:PORT -ErrorAction SilentlyContinue
$ok = Wait-AppReady 40 "http://127.0.0.1:$testPort"
Stop-Process -Id $t.Id -Force -ErrorAction SilentlyContinue
if (-not $ok) {
  Get-Content (Join-Path $work "test-error.log") -Tail 20 -ErrorAction SilentlyContinue | ForEach-Object { Say "  $_" Gray }
  Remove-Item -LiteralPath $new -Recurse -Force -ErrorAction SilentlyContinue
  Close-Failed "새 버전이 이 PC 의 자료로 켜지지 않아 바꾸지 않았습니다. 지금 버전을 그대로 씁니다. 위의 기록을 관리하는 분께 보여 주세요."
}
Say "  이 PC 의 자료로 켜지는 것을 확인했습니다." Green

# ── 3. 멈추고 백업 → 바꿔 끼우기 ──
Step "3. 바꿔 끼우기(서버를 잠깐 멈춥니다)"
[IO.File]::WriteAllText($mark, (Get-Date -Format "yyyy-MM-dd HH:mm:ss"))
Stop-AppServer
try {
  $backup = Backup-Data "before-update"
  Say "  백업: $backup" Green
} catch {
  Remove-Item -LiteralPath $mark -ErrorAction SilentlyContinue
  Start-AppServer
  Close-Failed "백업하지 못해 바꾸지 않았습니다: $($_.Exception.Message)"
}
$swapped = $false
try {
  if (Test-Path -LiteralPath $old) { Invoke-Retry { Remove-Item -LiteralPath $old -Recurse -Force } "지난번 예전 폴더($old)를 지우지" }
  Invoke-Retry { Rename-Item -LiteralPath $Root -NewName (Split-Path -Leaf $old) } "프로그램 폴더 이름을 바꾸지"
  $swapped = $true
  Invoke-Retry { Rename-Item -LiteralPath $new -NewName (Split-Path -Leaf $Root) } "새 프로그램 폴더 이름을 바꾸지"
  if (Test-Path -LiteralPath (Join-Path $old "설치 결과.txt")) { Copy-Item -LiteralPath (Join-Path $old "설치 결과.txt") $Root }
} catch {
  if ($swapped -and -not (Test-Path -LiteralPath $Root)) { try { Rename-Item -LiteralPath $old -NewName (Split-Path -Leaf $Root) } catch { } }
  Remove-Item -LiteralPath $mark -ErrorAction SilentlyContinue
  Start-AppServer
  Close-Failed $_.Exception.Message
}

# ── 4. 다시 켜기(안 열리면 되돌리기) ──
Step "4. 새 버전 켜기"
$Port = Get-Port
$Url = "http://localhost:$Port"
Register-ServerTask
Register-BackupTask
try { if (Set-AppFirewall) { Say "  방화벽: 모든 주소에서 열림(allowOtherSubnets)" Gray } else { Say "  방화벽: 같은 교내망(서브넷)만" Gray } } catch { Say "  방화벽 규칙을 맞추지 못했습니다: $($_.Exception.Message)" Yellow }
Start-AppServer
if (Wait-AppReady 60) {
  Remove-Item -LiteralPath $mark -ErrorAction SilentlyContinue
  try { Write-DesktopShortcuts } catch { }
  Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
  Say ""
  Say "업데이트를 마쳤습니다: $($cur.version) → $((Read-Version).version)" Green
  Say "(예전 프로그램은 $old 에 남겨 두었습니다. 다음 업데이트 때 지웁니다)" Gray
  Close-Done 5
}

Show-ServerLog
Say ""
Say "새 버전이 열리지 않아 예전 버전으로 되돌립니다…" Yellow
Stop-AppServer
try {
  $failed = "$Root.failed-$(Get-Date -Format 'yyyyMMddHHmmss')"
  Invoke-Retry { Rename-Item -LiteralPath $Root -NewName (Split-Path -Leaf $failed) } "새 프로그램 폴더를 치우지"
  Invoke-Retry { Rename-Item -LiteralPath $old -NewName (Split-Path -Leaf $Root) } "예전 프로그램 폴더를 되돌리지"
  $kept = Restore-Data $backup -JsonOnly
  Say "  자료를 업데이트 전 백업으로 되돌렸습니다(되돌리기 전 자료: $kept)." Gray
} catch { Say "  되돌리는 중 문제: $($_.Exception.Message)" Red }
$Port = Get-Port
$Url = "http://localhost:$Port"
Register-ServerTask
Register-BackupTask
Start-AppServer
Remove-Item -LiteralPath $mark -ErrorAction SilentlyContinue
if (Wait-AppReady 60) { Close-Failed "업데이트하지 못해 예전 버전($($cur.version))으로 되돌렸습니다. 지금은 예전처럼 쓸 수 있습니다. 위의 기록을 관리하는 분께 보여 주세요." }
Show-ServerLog
Close-Failed "예전 버전으로도 켜지지 않습니다. 설치.cmd 를 다시 실행하거나 관리하는 분께 위의 기록을 보여 주세요."
