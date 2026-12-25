@echo off
chcp 65001 >nul
cd /d "%~dp0"
node plc\ready.js || (pause & exit /b 1)
start "" cmd /c "timeout /t 1 /nobreak >nul & start http://localhost:8840"
node plc\serve.js
pause
