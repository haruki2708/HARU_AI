@echo off
rem Dong goi lai AI Desk thanh dist\win-unpacked\AI Desk.exe. Moi bo dem de o D (o C gan day).
cd /d "%~dp0"
set ELECTRON_CACHE=D:\AI_DESK\.cache\electron
set ELECTRON_BUILDER_CACHE=D:\AI_DESK\.cache\electron-builder
set npm_config_cache=D:\AI_DESK\.npm-cache
set CSC_IDENTITY_AUTO_DISCOVERY=false
call npx electron-builder --win dir
