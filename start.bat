@echo off
cd /d "%~dp0"
where python >nul 2>nul
if errorlevel 1 (
  where py >nul 2>nul
  if errorlevel 1 (
    echo Python not found. Install Python 3 or open public/ via any static server.
    pause
    exit /b 1
  )
  py -3 serve.py --open
  pause
  exit /b
)
python serve.py --open
pause
