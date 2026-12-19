# 제거: 서버 · 자동 백업 · 방화벽 규칙 · 바탕화면 바로가기 · 프로그램 폴더를 지운다.
#   자료(C:\BoilrangData)는 묻고 나서만 지운다(기본은 남김).
# 실행: 프로그램 폴더의 '제거.cmd' 더블클릭.  -Yes: 묻지 않고 제거(자료는 남김, 시험용)
param([switch]$Yes)
$ErrorActionPreference = "Stop"
if ($Yes) { $global:WtYes = $true }
. (Join-Path $PSScriptRoot "common.ps1")
$fwd = @()
if ($Yes) { $fwd += "-Yes" }
Restart-AsAdmin $PSCommandPath $fwd

Say "보일랑을 이 PC 에서 지웁니다: $Root" Cyan
if (-not $Yes) {
  $go = Read-Host "지우려면 예 를 입력하세요"
  if ($go -ne "예") { Say "아무것도 지우지 않았습니다."; Wait-Enter; exit 0 }
}
$dropData = $false
if (-not $Yes -and (Test-Path -LiteralPath $DataDir)) {
  Say "자료 폴더: $DataDir (업무 · 의견 · 처리 기록 · 올린 파일 · 백업)" Yellow
  $a = Read-Host "자료도 지우려면 자료 삭제 라고 입력하세요(그냥 Enter: 자료는 남김)"
  $dropData = ($a -eq "자료 삭제")
}
Stop-AppServer
Unregister-ScheduledTask -TaskName $ServerTask -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $BackupTask -Confirm:$false -ErrorAction SilentlyContinue
Remove-NetFirewallRule -DisplayName $FirewallRule -ErrorAction SilentlyContinue
Remove-DesktopShortcuts
foreach ($d in @("$Root.old", "$Root.new")) { if (Test-Path -LiteralPath $d) { Remove-Item -LiteralPath $d -Recurse -Force -ErrorAction SilentlyContinue } }
if ($dropData) { Remove-Item -LiteralPath $DataDir -Recurse -Force -ErrorAction SilentlyContinue; Say "자료 폴더를 지웠습니다." }
else { Say "자료는 남겨 두었습니다: $DataDir (다시 설치하면 그대로 이어서 씁니다)" Green }
# 이 스크립트가 든 폴더는 창이 닫힌 뒤 지운다
Set-Location $env:TEMP
Start-Process cmd.exe -ArgumentList "/c timeout /t 3 /nobreak >nul & rd /s /q `"$Root`"" -WindowStyle Hidden
Say "지웠습니다. 프로그램 폴더는 잠시 뒤 지워집니다." Green
Close-Done 3
