# 서버 지킴이: node server\server.js 를 켜고, 멈추면 10초 뒤 다시 켠다.
# 작업 스케줄러 'boilrang server' 가 PC 를 켤 때(Windows 에 로그인하지 않아도) SYSTEM 계정으로 실행한다.
# 기록: C:\BoilrangData\logs\ (server.log 서버 출력, server-error.log 오류, run-server.log 켜고 멈춘 때)
$ErrorActionPreference = "Continue"
. (Join-Path $PSScriptRoot "common.ps1")

# 하나만 돈다
$first = $false
$runMutex = New-Object System.Threading.Mutex($true, "Global\BoilrangServer", [ref]$first)
if (-not $first) { exit 0 }

New-Item -ItemType Directory -Force $LogDir | Out-Null
$runLog = Join-Path $LogDir "run-server.log"
function Log([string]$m) { Add-Content -Path $runLog -Value "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss') $m" -Encoding UTF8 }

# 방화벽 규칙을 켤 때마다 맞춘다(예전 버전에서 업데이트해도 새 규칙이 들어가게)
try { if (Set-AppFirewall) { Log "방화벽: 모든 주소(allowOtherSubnets)" } else { Log "방화벽: 같은 교내망(서브넷)만" } } catch { Log "방화벽 규칙을 맞추지 못했습니다: $($_.Exception.Message)" }

$env:DATA_DIR = $DataDir
$server = Join-Path $Root "server\server.js"
while ($true) {
  $node = Find-Node
  if (-not $node) { Log "Node.js 를 찾지 못했습니다. 1분 뒤 다시 봅니다."; Start-Sleep -Seconds 60; continue }
  if (-not (Test-Path -LiteralPath $server)) { Log "프로그램 파일이 없습니다: $server (업데이트 중이면 곧 생깁니다)"; Start-Sleep -Seconds 15; continue }
  if ((Test-Path $runLog) -and (Get-Item $runLog).Length -gt 1MB) { Move-Item $runLog "$runLog.1" -Force }
  foreach ($f in @("server.log", "server-error.log")) {
    $p = Join-Path $LogDir $f
    if (Test-Path $p) { Move-Item $p "$p.1" -Force -ErrorAction SilentlyContinue }
  }
  Log "서버 켬: http://localhost:$Port ($((Read-Version).version))"
  $s = Start-Process -FilePath $node -ArgumentList "`"$server`"" -WorkingDirectory $Root -NoNewWindow -Wait -PassThru `
    -RedirectStandardOutput (Join-Path $LogDir "server.log") -RedirectStandardError (Join-Path $LogDir "server-error.log")
  Log "서버가 멈췄습니다(코드 $($s.ExitCode)). 10초 뒤 다시 켭니다."
  Start-Sleep -Seconds 10
}
