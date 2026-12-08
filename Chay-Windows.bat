@echo off
cd /d "%~dp0"
where node >nul 2>nul || (echo May chua co Node.js. Hay cai ban LTS tai https://nodejs.org roi bam dup file nay lai. & pause & exit /b 1)
node server.js
