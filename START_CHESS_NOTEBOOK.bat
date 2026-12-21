@echo off
setlocal
cd /d "%~dp0"

where.exe npm >nul 2>&1
if errorlevel 1 (
  echo Node.js and npm are required to run Chess Notebook.
  echo Install Node.js, then double-click this file again.
  pause
  exit /b 1
)

if not exist "node_modules\vite\bin\vite.js" (
  echo Installing Chess Notebook dependencies. This may take a few minutes on first run...
  call npm install
  if errorlevel 1 (
    echo Dependency installation failed. Check your internet connection and try again.
    pause
    exit /b 1
  )
)

set "APP_URL=http://localhost:5174/"
call :is_app_available
if not errorlevel 1 goto open_app

start "Chess Notebook Server" /D "%~dp0" cmd /k "npm run dev"

for /L %%i in (1,1,40) do (
  call :is_app_available
  if not errorlevel 1 goto open_app
  timeout /t 1 /nobreak >nul
)

echo Chess Notebook did not become available. Check the server window for an error.
pause
exit /b 1

:open_app
start "" "%APP_URL%"
echo Chess Notebook opened in your browser.
echo Keep the Chess Notebook Server window open while using the app.
exit /b 0

:is_app_available
powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "$page = try { (Invoke-WebRequest -Uri '%APP_URL%' -UseBasicParsing -TimeoutSec 1).Content } catch { '' }; if ($page -match 'Chess Notebook') { exit 0 } else { exit 1 }" >nul 2>&1
exit /b %errorlevel%
