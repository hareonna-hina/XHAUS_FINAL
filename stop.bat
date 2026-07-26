@echo off
rem XHAUS one-click stop (ASCII-named alias of 一键停止.bat)
chcp 65001 >nul
cd /d "%~dp0"
set PYTHONIOENCODING=utf-8
where py >nul 2>nul
if %errorlevel%==0 (
  py -3 launcher.py stop
  goto end
)
where python >nul 2>nul
if %errorlevel%==0 (
  python launcher.py stop
  goto end
)
echo [ERROR] Python 3 not found.
:end
echo.
pause
