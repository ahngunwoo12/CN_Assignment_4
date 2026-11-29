@echo off
setlocal
cd /d "%~dp0"
set "PACKET_LAB_NODE="
if exist "%~dp0runtime\node.exe" set "PACKET_LAB_NODE=%~dp0runtime\node.exe"
if not defined PACKET_LAB_NODE for /f "delims=" %%N in ('where node 2^>nul') do if not defined PACKET_LAB_NODE set "PACKET_LAB_NODE=%%N"
if not defined PACKET_LAB_NODE if exist "%ProgramFiles%\nodejs\node.exe" set "PACKET_LAB_NODE=%ProgramFiles%\nodejs\node.exe"
if not defined PACKET_LAB_NODE for /d %%R in ("%ProgramFiles%\WindowsApps\OpenAI.CodexPrimaryRuntime.v*") do if exist "%%R\dependencies\node\bin\node.exe" set "PACKET_LAB_NODE=%%R\dependencies\node\bin\node.exe"
if not defined PACKET_LAB_NODE (
  echo Node.js 20 or later is required. Install from https://nodejs.org/
  pause
  exit /b 1
)
echo The browser will open after the local server is ready.
echo Close this window or press Ctrl+C to stop the local experiment.
set "NODE_OPTIONS="
"%PACKET_LAB_NODE%" "%~dp0classroom.mjs" %*
set "PACKET_LAB_RESULT=%errorlevel%"
if "%~1"=="--check" exit /b %PACKET_LAB_RESULT%
if not "%PACKET_LAB_RESULT%"=="0" pause
exit /b %PACKET_LAB_RESULT%
