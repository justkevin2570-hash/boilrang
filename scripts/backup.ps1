# 자료 백업: C:\BoilrangData\backups 에 날짜·시각이 붙은 ZIP(업무·의견·기록·올린 파일·설정)을 만든다.
#   -Auto(작업 스케줄러, 매일 12:30 · 17:30): 지난 백업 뒤 바뀐 것이 없으면 건너뛴다
#   손으로: 프로그램 폴더에서  powershell -ExecutionPolicy Bypass -File scripts\backup.ps1
# 백업 ZIP 은 USB 등 다른 곳에도 가끔 복사해 두세요(PC 가 고장 나도 살릴 수 있게). 되살리기: scripts\restore.ps1
param([switch]$Auto)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "common.ps1")

$store = Join-Path $DataDir "store.json"
if (-not (Test-Path -LiteralPath $store)) { Say "자료 파일이 없습니다: $store" Red; exit 1 }
if ($Auto -and (Test-Path (Join-Path $DataDir "updating.txt"))) { exit 0 }

# 바뀐 것이 있는지: store.json 내용 + 올린 파일 수·크기
$up = @(Get-ChildItem -LiteralPath (Join-Path $DataDir "uploads") -Recurse -File -ErrorAction SilentlyContinue)
$sig = (Get-FileHash -LiteralPath $store -Algorithm SHA256).Hash + "|" + $up.Count + "|" + (($up | Measure-Object Length -Sum).Sum)
$sigFile = Join-Path $BackupDir "last.txt"
if ($Auto -and (Test-Path $sigFile) -and ([IO.File]::ReadAllText($sigFile).Trim() -eq $sig)) { exit 0 }

try {
  $zip = Backup-Data
  New-Item -ItemType Directory -Force $BackupDir | Out-Null
  [IO.File]::WriteAllText($sigFile, $sig)
  Remove-OldBackups
  Say "백업했습니다: $zip" Green
} catch {
  Say "백업하지 못했습니다: $($_.Exception.Message)" Red
  exit 1
}
