@echo off
rem ==========================================================================
rem  start.cmd: double-click to run Northside Studio locally.
rem  Starts server.py (Python 3, standard library only) and opens the customer
rem  page and the owner dashboard in two browser tabs. Close this window or
rem  press Ctrl+C to stop. Works from any folder, including paths with spaces.
rem ==========================================================================
setlocal
title Northside Studio - local server

rem %~dp0 is the folder this file is in (always ends with a backslash).
set "APP_DIR=%~dp0"
cd /d "%APP_DIR%"

rem Find Python 3: the Windows launcher first, then "python" if it is Python 3.
set "PY="
py -3 -c "import sys; sys.exit(0 if sys.version_info[0] == 3 else 1)" >nul 2>&1
if not errorlevel 1 set "PY=py -3"
if not defined PY (
  python -c "import sys; sys.exit(0 if sys.version_info[0] == 3 else 1)" >nul 2>&1
  if not errorlevel 1 set "PY=python"
)
if not defined PY goto :no_python

rem Any extra arguments (for example --no-browser) are passed on to server.py.
%PY% "%APP_DIR%server.py" %*
set "EXIT_CODE=%ERRORLEVEL%"

rem Keep the window open on errors (for example, port 8000 already in use).
if not "%EXIT_CODE%"=="0" (
  echo.
  echo  The server could not keep running. Read the message above.
  echo.
  pause
)
endlocal & exit /b %EXIT_CODE%

:no_python
echo.
echo  Python 3 was not found, so Northside Studio cannot start.
echo.
echo  To fix this:
echo    1. Download Python 3 from https://www.python.org/downloads/windows/
echo    2. Run the installer and tick "Add python.exe to PATH".
echo    3. Double-click start.cmd again.
echo.
echo  No extra packages are needed.
echo.
pause
endlocal & exit /b 1
