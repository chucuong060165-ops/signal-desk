@echo off
REM Bấm đúp để chạy bot vào lệnh trên Windows (cần cài Node.js 18+ từ nodejs.org)
cd /d "%~dp0"
if not exist .env copy .env.example .env
echo Bot vao lenh dang chay. Dong cua so nay de dung.
:loop
node ..\bot\executor.mjs
echo Bot dung - tu khoi dong lai sau 10 giay
timeout /t 10 >nul
goto loop
