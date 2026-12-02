@echo off
rem Démarrage d'Infinite Scrapper : trouve Node.js (même hors du PATH), puis scripts\demarrage.js vérifie la version,
rem installe les dépendances, compile si besoin, lance le serveur et ouvre la page d'état de l'installation.
setlocal EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"
title Infinite Scrapper

set "NODE_EXE="
for /f "delims=" %%i in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%i"
if defined NODE_EXE set "DANS_PATH=1"

if not defined NODE_EXE (
    rem Emplacements habituels hors du PATH : installation standard d'abord
    call :chercher "%ProgramFiles%\nodejs\node.exe"
    call :chercher "%LOCALAPPDATA%\Programs\nodejs\node.exe"
)
if not defined NODE_EXE (
    rem Puis nvm-windows et Node fourni avec IntelliJ : la dernière version listée, donc la plus récente, l'emporte
    for /d %%d in ("%APPDATA%\nvm\v*") do call :prendre "%%d\node.exe"
    for /d %%d in ("%APPDATA%\JetBrains\*") do for /d %%v in ("%%d\node\versions\*") do call :prendre "%%v\node.exe"
)
if defined NODE_EXE if not defined DANS_PATH set "AIS_NODE_HORS_PATH=1"

if not defined NODE_EXE (
    echo.
    echo  Node.js est introuvable sur ce poste : Infinite Scrapper en a besoin.
    echo  La page d'aide qui s'ouvre explique comment l'installer.
    echo.
    set "AIDE=%~dp0src\server\public\demarrage.html"
    set "AIDE=!AIDE:\=/!"
    if defined AIS_SANS_OUVRIR (echo  Page : file:///!AIDE!#sans-node) else (start "" "file:///!AIDE!#sans-node" & pause)
    exit /b 1
)

for %%f in ("%NODE_EXE%") do set "NODE_DIR=%%~dpf"
set "PATH=%NODE_DIR%;%PATH%"
echo  Node.js : %NODE_EXE%
"%NODE_EXE%" scripts\demarrage.js
set "CODE=%ERRORLEVEL%"
if not "%CODE%"=="0" if not defined AIS_SANS_OUVRIR pause
exit /b %CODE%

:chercher
if not defined NODE_EXE if exist "%~1" set "NODE_EXE=%~1"
exit /b

:prendre
if exist "%~1" set "NODE_EXE=%~1"
exit /b
