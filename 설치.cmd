@echo off
rem Installs the Boilrang server on this PC (asks for admin rights). Safe to run again.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\install.ps1"
