@echo off
setlocal
cd /d "%~dp0"
if exist "%APPDATA%\ToolboxNext" (
  echo Toolbox Next profile already exists. No files were changed.
  pause
  exit /b 1
)
echo Import local tasks, rewards, habits and reflections before starting Toolbox Next.
echo Close both versions now. This will leave the original profile unchanged.
choice /c YN /m "Import and launch"
if errorlevel 2 exit /b 0
if errorlevel 1 goto import
exit /b 1
:import
node "%~dp0import-local-data.mjs" --apply
if errorlevel 1 (
  echo Import failed. Check Node.js 24 and the source profile.
  pause
  exit /b 1
)
start "" "%~dp0ToolboxNext.exe"
