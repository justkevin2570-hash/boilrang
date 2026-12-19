# 되살리기: 백업 ZIP 하나를 골라 자료(업무·의견·기록·올린 파일·설정)를 그때로 되돌린다.
#   지금 자료는 지우지 않고 backups\before-restore-날짜 폴더에 옮겨 둔다.
# 실행: 프로그램 폴더에서  powershell -ExecutionPolicy Bypass -File scripts\restore.ps1   (ZIP 을 직접 정하려면 -Zip <경로>)
param([string]$Zip)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")
$fwd = @()
if ($Zip) { $fwd = @("-Zip", "`"$Zip`"") }
Restart-AsAdmin $PSCommandPath $fwd

if (-not $Zip) {
  $list = @(Get-ChildItem -LiteralPath $BackupDir -Filter "boilrang-*.zip" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 15)
  if (-not $list.Count) { Close-Failed "백업이 없습니다: $BackupDir" }
  Say "되살릴 백업을 고르세요:" Cyan
  for ($i = 0; $i -lt $list.Count; $i++) { Say ("  {0,2}. {1}  ({2:yyyy-MM-dd HH:mm})" -f ($i + 1), $list[$i].Name, $list[$i].LastWriteTime) }
  $n = Read-Host "번호(그만두려면 Enter)"
  if (-not ($n -match '^\d+$') -or [int]$n -lt 1 -or [int]$n -gt $list.Count) { Say "아무것도 바꾸지 않았습니다."; Wait-Enter; exit 0 }
  $Zip = $list[[int]$n - 1].FullName
}
if (-not (Test-Path -LiteralPath $Zip)) { Close-Failed "백업 파일이 없습니다: $Zip" }

Say "서버를 멈추고 되돌립니다…"
Stop-AppServer
try {
  $kept = Restore-Data $Zip
  Say "  되돌렸습니다. 되돌리기 전 자료: $kept" Green
} catch {
  Start-AppServer
  Close-Failed "되돌리지 못했습니다: $($_.Exception.Message)"
}
Start-AppServer
if (Wait-AppReady 60) { Say "서버를 다시 켰습니다: $Url" Green; Close-Done 5 }
Show-ServerLog
Close-Failed "서버가 열리지 않습니다. 위의 기록을 관리하는 분께 보여 주세요."
