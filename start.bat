@echo off
setlocal
title XHAUS v4 - One-click start
rem XHAUS v4 one-click start (ASCII-named alias of the Chinese launcher)
chcp 65001 >nul
cd /d "%~dp0"
rem Force Python and child processes (especially pip) to read UTF-8 config files.
set PYTHONUTF8=1
set PYTHONIOENCODING=utf-8
set PIP_DISABLE_PIP_VERSION_CHECK=1
py -3 --version >nul 2>nul
if errorlevel 1 goto try_python
py -3 "%~dp0launcher.py" start
set "XHAUS_EXIT=%ERRORLEVEL%"
goto done

:try_python
python --version >nul 2>nul
if errorlevel 1 goto no_python
python "%~dp0launcher.py" start
set "XHAUS_EXIT=%ERRORLEVEL%"
goto done

:no_python
echo [ERROR] Python 3 not found. Install it from https://www.python.org/downloads/
echo         IMPORTANT: check "Add Python to PATH" during installation.
set "XHAUS_EXIT=1"

:done
if "%XHAUS_EXIT%"=="0" goto pause_and_exit
echo.
echo [XHAUS] Startup failed. Run doctor.bat for diagnostics.
echo [XHAUS] Log: "%~dp0.run\launcher\launcher.log"

:pause_and_exit
echo.
pause
exit /b %XHAUS_EXIT%
