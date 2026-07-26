@echo off
rem XHAUS one-click start (ASCII-named alias of 一键启动.bat)
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 launcher.py start
  goto end
)
where python >nul 2>nul
if %errorlevel%==0 (
  python launcher.py start
  goto end
)
echo [ERROR] Python 3 not found. Install it from https://www.python.org/downloads/
echo         IMPORTANT: check "Add Python to PATH" during installation.
:end
echo.
pause
