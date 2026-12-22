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

rem Indique au bot qu'il est lance par ce fichier (/bot restart compte sur la boucle ci-dessous)
set BOT_LAUNCHER=start.bat

:loop
node index.js
set CODE=%errorlevel%
echo.
rem 10 = /bot stop : on s'arrete
if "%CODE%"=="10" goto stopped
rem 11 = /bot restart : on relance tout de suite
if "%CODE%"=="11" (
    echo Redemarrage du bot...
    goto loop
)
echo Le bot s'est arrete (code %CODE%). Redemarrage dans 5 secondes (ferme la fenetre pour arreter)...
timeout /t 5 >nul
goto loop

:stopped
echo Le bot a ete eteint avec /bot stop. Relance start.bat pour le rallumer.
timeout /t 15
exit /b 0
