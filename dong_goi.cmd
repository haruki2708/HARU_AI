@echo off
rem Dong goi lai AI Desk thanh dist\win-unpacked\AI Desk.exe. Moi bo dem de o D (o C gan day).
rem Neu AI Desk dang mo thi ban moi nam o dist_next; dong AI Desk roi chay cap_nhat.cmd de thay.
cd /d "%~dp0"
set ELECTRON_CACHE=D:\AI_DESK\.cache\electron
set ELECTRON_BUILDER_CACHE=D:\AI_DESK\.cache\electron-builder
set npm_config_cache=D:\AI_DESK\.npm-cache
set CSC_IDENTITY_AUTO_DISCOVERY=false
set OUT=dist
tasklist /FI "IMAGENAME eq AI Desk.exe" | findstr /I /C:"AI Desk.exe" >nul && set OUT=dist_next
call npx electron-builder --win dir --config.directories.output=%OUT%
if "%OUT%"=="dist_next" echo AI Desk dang mo: ban moi o dist_next. Dong AI Desk roi chay cap_nhat.cmd.
