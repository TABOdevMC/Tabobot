@echo off
chcp 65001 >nul
title Bot WhatsApp
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
    echo Node.js est introuvable. Installe-le depuis https://nodejs.org puis relance.
    pause
    exit /b 1
)

if not exist node_modules (
    echo Installation des dependances...
    call npm install
)

:loop
call npm start
echo.
echo Le bot s'est arrete. Redemarrage dans 5 secondes (ferme la fenetre pour arreter)...
timeout /t 5 >nul
goto loop
