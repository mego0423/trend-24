@echo off
chcp 65001 >nul
title ترند العرب
where node >nul 2>nul
if errorlevel 1 (
  echo Node.js مش متسطب. نزله من https://nodejs.org وارجع شغل الملف تاني.
  pause
  exit /b
)
echo بنشغل الموقع... افتح المتصفح على http://localhost:3000
start "" http://localhost:3000
node server.js
pause
