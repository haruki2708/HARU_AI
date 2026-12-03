@echo off
rem Thay ban AI Desk dang dung bang ban moi dong goi trong dist_next (khi dong goi luc AI Desk dang mo), roi mo lai.
cd /d "%~dp0"
tasklist /FI "IMAGENAME eq AI Desk.exe" | findstr /I /C:"AI Desk.exe" >nul && (echo Hay dong AI Desk truoc roi chay lai tep nay. & pause & exit /b 1)
if not exist "dist_next\win-unpacked\AI Desk.exe" (echo Khong co ban moi trong dist_next. & pause & exit /b 1)
robocopy "dist_next\win-unpacked" "dist\win-unpacked" /MIR /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 (echo Chep ban moi bi loi. & pause & exit /b 1)
rmdir /s /q dist_next
start "" "dist\win-unpacked\AI Desk.exe"
