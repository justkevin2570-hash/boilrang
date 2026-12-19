# 학교 PC 설치(서버 PC 한 대에): 점검 → C:\Boilrang 에 복사 → Node.js 설치 → 서버 등록(PC 를 켜면 저절로)
#   → 방화벽 · 절전 · 자동 백업 → 바탕화면 바로가기 → 선생님들께 안내할 주소 → 관리 비밀번호 정하기 화면 열기
# 실행: 받은 폴더의 '설치.cmd' 더블클릭(관리자 권한을 묻습니다). 여러 번 실행해도 됩니다.
# 받은 ZIP 을 어디에 풀든(다운로드 폴더 등) 이 폴더의 파일을 C:\Boilrang 으로 복사한 뒤 거기서 설치를 이어 간다.
# 자료는 C:\BoilrangData 에 둔다(프로그램을 바꿔 끼워도 그대로).
# -Yes: 묻지 않고 설치(시험용)
param([switch]$Yes, [string]$From)
$ErrorActionPreference = "Stop"
if ($Yes) { $global:WtYes = $true }
. (Join-Path $PSScriptRoot "common.ps1")

function Step([string]$msg) { Write-Host ""; Write-Host "▶ $msg" -ForegroundColor Cyan }
function Stop-Install([string]$msg) { Say ""; Say "설치를 멈췄습니다." Red; Close-Failed $msg }
function Has([string]$cmd) { [bool](Get-Command $cmd -ErrorAction SilentlyContinue) }

$fwd = @()
if ($Yes) { $fwd += "-Yes" }
Restart-AsAdmin $PSCommandPath $fwd

$here = [IO.Path]::GetFullPath($Root).TrimEnd('\')
$installed = Get-InstalledFolder
$target = if ($installed) { $installed } else { $DefaultRoot }

if (-not $From) {
  Say "==============================================" Cyan
  Say "  보일랑  학교 서버 PC 설치" Cyan
  Say "==============================================" Cyan

  Step "1. 이 PC 점검"
  $problems = @()
  $build = [int](Get-CimInstance Win32_OperatingSystem).BuildNumber
  if ($build -lt 17763) { $problems += "Windows 버전이 낮습니다(빌드 $build). Windows 10 1809 이상이나 Windows 11 이 필요합니다." } else { Say "  Windows 빌드 $build : 통과" Green }
  if (-not [Environment]::Is64BitOperatingSystem) { $problems += "64비트 Windows 가 필요합니다." }
  $freeGB = [math]::Round((Get-PSDrive -Name ($target.Substring(0, 1))).Free / 1GB, 1)
  if ($freeGB -lt 1) { $problems += "남은 공간이 ${freeGB}GB 입니다. 1GB 이상 비워 주세요." } else { Say "  남은 공간 ${freeGB}GB : 통과" Green }
  if ((Get-NodeMajor) -lt 20) {
    if (-not (Has "winget")) { $problems += "Node.js 가 없고 자동 설치 도구(winget)도 없습니다. https://nodejs.org 에서 LTS 를 설치하거나, Microsoft Store 에서 '앱 설치 관리자'를 설치한 뒤 다시 실행하세요." }
    else { Say "  Node.js : 없음(설치합니다)" Yellow }
  } else { Say "  Node.js $(& (Find-Node) --version) : 있음" Green }
  $busy = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
  if ($busy -and -not $installed) { $problems += "$Port 번 포트를 다른 프로그램이 쓰고 있습니다. 그 프로그램을 끄거나 $DataDir\config.json 에 { `"port`": 8090 } 처럼 다른 포트를 적은 뒤 다시 실행하세요." }
  if ($problems.Count) {
    Say ""
    Say "이 PC 에서는 아직 설치할 수 없습니다:" Red
    foreach ($p in $problems) { Say "  · $p" Red }
    Close-Failed ""
  }
  Say ""
  Say "점검을 통과했습니다." Green
  if ($installed) { Say "설치할 곳: $target  (이미 설치된 것을 이 버전으로 바꿉니다. 자료는 그대로)" } else { Say "설치할 곳: $target" }
  Say "자료는 $DataDir 에 둡니다." Gray
  if (-not $Yes) {
    $go = Read-Host "설치하려면 예 를 입력하세요"
    if ($go -ne "예") { Say "설치하지 않았습니다. 아무것도 바뀌지 않았습니다."; Wait-Enter; exit 0 }
  }

  # 받은 폴더에서 실행했으면 설치할 자리로 복사하고 거기서 이어 간다
  if ($target -ine $here) {
    Step "$target 에 프로그램 복사"
    if ($installed) { Stop-AppServer }
    New-Item -ItemType Directory -Force $target | Out-Null
    robocopy $here $target /MIR /NFL /NDL /NJH /NJS /NP /XD ".git" "data" "docs" "test" ".github" /XF "설치 결과.txt" | Out-Null
    if ($LASTEXITCODE -ge 8) { Stop-Install "$target 에 파일을 복사하지 못했습니다(robocopy $LASTEXITCODE)." }
    Say "  복사했습니다." Green
    Set-Location $env:TEMP
    $a = @("-From", $here)
    if ($Yes) { $a += "-Yes" }
    & (Join-Path $target "scripts\install.ps1") @a
    exit $LASTEXITCODE
  }
}

Step "2. Node.js"
if ((Get-NodeMajor) -lt 20) {
  Say "  Node.js(LTS) 설치 중…"
  winget install --id OpenJS.NodeJS.LTS -e --silent --accept-package-agreements --accept-source-agreements | Out-Host
  Refresh-Path
  if ((Get-NodeMajor) -lt 20) { Stop-Install "Node.js 를 설치하지 못했습니다. https://nodejs.org 에서 LTS 버전을 직접 설치한 뒤 다시 실행하세요." }
}
$node = Find-Node
Say "  Node.js $(& $node --version) : $node" Green

Step "3. 자료 폴더"
New-Item -ItemType Directory -Force $DataDir, $BackupDir, $LogDir | Out-Null
# 서버(SYSTEM 계정)가 PATH 와 상관없이 같은 node 를 쓰게 적어 둔다
[IO.File]::WriteAllText($NodeFile, $node)
# 시험 삼아 '시작'으로 켜 쓰던 자료(받은 폴더의 data)가 있고 아직 자료가 없으면 가져온다
$oldData = if ($From) { Join-Path $From "data" } else { Join-Path $Root "data" }
if ((Test-Path (Join-Path $oldData "store.json")) -and -not (Test-Path (Join-Path $DataDir "store.json"))) {
  robocopy $oldData $DataDir /E /NFL /NDL /NJH /NJS /NP | Out-Null
  Say "  받은 폴더에서 쓰던 자료를 가져왔습니다: $oldData" Green
}
Say "  $DataDir" Green

Step "4. 서버 켜기(PC 를 켜면 저절로 켜지게)"
Stop-AppServer
Register-ServerTask
Start-AppServer
if (-not (Wait-AppReady 60)) { Show-ServerLog; Stop-Install "서버가 열리지 않습니다. 위의 기록을 관리하는 분께 보여 주세요." }
Say "  열림: $Url ($((Read-Version).version))" Green

Step "5. 방화벽 · 절전 · 자동 백업"
try {
  Remove-NetFirewallRule -DisplayName $FirewallRule -ErrorAction SilentlyContinue
  New-NetFirewallRule -DisplayName $FirewallRule -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Domain,Private,Public | Out-Null
  Say "  방화벽: 교내 PC 에서 $Port 번으로 들어오게 열었습니다" Green
} catch { Say "  방화벽 규칙을 만들지 못했습니다: $($_.Exception.Message)" Yellow }
powercfg /change standby-timeout-ac 0 2>$null | Out-Null
powercfg /change hibernate-timeout-ac 0 2>$null | Out-Null
Say "  절전: 꺼지지 않게(화면만 꺼짐)" Green
Register-BackupTask
Say "  자동 백업: 매일 12:30 · 17:30 → $BackupDir" Green

Step "6. 바탕화면 바로가기"
Write-DesktopShortcuts
Say "  '보일랑' · '보일랑 관리' · '보일랑 업데이트'" Green

$lines = @("보일랑 설치를 마쳤습니다. ($(Get-Date -Format 'yyyy-MM-dd HH:mm'), $((Read-Version).version))", "")
$ips = Get-LanIps
if ($ips.Count) {
  $lines += "선생님들께 안내할 주소(교내 PC 브라우저 즐겨찾기):"
  foreach ($ip in $ips) { $lines += "  http://${ip}:$Port" }
  $lines += "※ 이 주소가 바뀌지 않도록 정보부에서 고정 IP 를 받아 두세요."
} else { $lines += "이 PC 의 교내망 주소를 찾지 못했습니다. 랜선을 연결한 뒤 'ipconfig' 로 IPv4 주소를 확인해 http://주소:$Port 로 안내하세요." }
$lines += ""
$lines += "※ 처음 할 일: 이 PC 에서 바탕화면 '보일랑 관리'를 열어 관리 비밀번호를 정하세요(이 PC 에서만 정할 수 있습니다)."
$lines += "※ PC 를 켜면 서버가 저절로 켜집니다(Windows 로그인 없이도). 절전으로 꺼지지 않게만 해 두세요."
$lines += "※ 자료: $DataDir   백업: $BackupDir (매일 12:30 · 17:30, 바뀐 것이 있을 때)"
$lines += "※ 새 버전: 바탕화면 '보일랑 업데이트'"
$lines += "※ 프로그램 폴더: $Root"
if ($From) { $lines += "※ 받은 폴더($From)와 내려받은 ZIP 은 이제 지워도 됩니다." }
[IO.File]::WriteAllLines((Join-Path $Root "설치 결과.txt"), $lines, (New-Object Text.UTF8Encoding($true)))

Say ""
Say "==============================================" Green
foreach ($l in $lines) { Say $l Green }
Say "==============================================" Green
Say "(이 내용은 $Root\설치 결과.txt 에도 저장했습니다)"
if (-not $Yes) {
  if (Test-Path (Join-Path $DataDir "admin.json")) { Start-Process "$Url/" } else { Start-Process "$Url/admin" }
}
Wait-Enter
