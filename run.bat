@echo off
cd /d %~dp0
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js পাওয়া যায়নি। https://nodejs.org থেকে Node 20 LTS ইনস্টল করে আবার চালান।
  pause
  exit /b 1
)
if not exist node_modules (
  echo প্রথমবার dependency ইনস্টল হচ্ছে...
  call npm install
)
call npm start
pause
