@echo off
setlocal
title Detener Circulos 2027 - Acceso compartido
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\compartir-windows.ps1" -Detener
set "CIRCULOS_RESULTADO=%ERRORLEVEL%"
pause
exit /b %CIRCULOS_RESULTADO%
