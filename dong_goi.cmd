@echo off
rem Dong goi lai AI Desk thanh dist\win-unpacked\AI Desk.exe. Moi bo dem de o D (o C gan day).
cd /d "%~dp0"
set ELECTRON_CACHE=D:\AI_DESK\.cache\electron
set ELECTRON_BUILDER_CACHE=D:\AI_DESK\.cache\electron-builder
set npm_config_cache=D:\AI_DESK\.npm-cache
set CSC_IDENTITY_AUTO_DISCOVERY=false
rem Cong cu dieu khien may (chup man hinh, chuot, ban phim) bien dich tu src\mcp\desk_input.cs
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:exe /optimize /out:src\mcp\desk_input.exe /r:System.Drawing.dll /r:System.Windows.Forms.dll src\mcp\desk_input.cs || exit /b 1
call npx electron-builder --win dir
