@echo off
rem Dong goi lai HARU AI (truoc day ten AI Desk) thanh dist\win-unpacked\HARU AI.exe. Moi bo dem de o D (o C gan day).
rem Neu app dang mo thi ban moi nam o dist_next; dong app roi chay cap_nhat.cmd de thay.
cd /d "%~dp0"
set ELECTRON_CACHE=D:\AI_DESK\.cache\electron
set ELECTRON_BUILDER_CACHE=D:\AI_DESK\.cache\electron-builder
set npm_config_cache=D:\AI_DESK\.npm-cache
set CSC_IDENTITY_AUTO_DISCOVERY=false
set OUT=dist
tasklist | findstr /I /C:"AI Desk.exe" /C:"HARU AI.exe" >nul && set OUT=dist_next
call npx electron-builder --win dir --config.directories.output=%OUT%
if "%OUT%"=="dist_next" echo App dang mo: ban moi o dist_next. Dong app roi chay cap_nhat.cmd.
