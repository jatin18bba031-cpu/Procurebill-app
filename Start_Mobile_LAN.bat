@echo off
title ProcureBill Mobile + Desktop LAN Server
echo Starting ProcureBill with Wi-Fi / Mobile Phone LAN access enabled...
echo If Windows Firewall asks for permission, allow Private Networks so your phone can connect.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Lan -OpenBrowser
pause
