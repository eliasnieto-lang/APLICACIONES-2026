@echo off
setlocal
title Circulos 2027 - Acceso compartido
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\compartir-windows.ps1" %*
set "CIRCULOS_RESULTADO=%ERRORLEVEL%"
pause
exit /b %CIRCULOS_RESULTADO%
