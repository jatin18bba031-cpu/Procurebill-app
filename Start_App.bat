@echo off
title ProcureBill - Vendor Procurement & Client Billing System
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -OpenBrowser
pause
