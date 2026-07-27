@echo off
setlocal
title XHAUS v4 - Diagnostics
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
py -3 --version >nul 2>nul
if errorlevel 1 goto try_python
py -3 "%~dp0launcher.py" doctor
set "XHAUS_EXIT=%ERRORLEVEL%"
goto done

:try_python
python --version >nul 2>nul
if errorlevel 1 goto no_python
python "%~dp0launcher.py" doctor
set "XHAUS_EXIT=%ERRORLEVEL%"
goto done

:no_python
echo [ERROR] Python 3 not found. Install Python 3.10+ first:
echo         https://www.python.org/downloads/
set "XHAUS_EXIT=1"

:done
echo.
pause
exit /b %XHAUS_EXIT%
