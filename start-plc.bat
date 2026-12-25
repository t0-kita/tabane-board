@echo off
chcp 65001 >nul
cd /d "%~dp0"
node plc\ready.js || (pause & exit /b 1)
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:8839 & start http://localhost:8838"
node plc\start.js
pause
