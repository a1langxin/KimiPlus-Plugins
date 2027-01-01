@echo off
setlocal DisableDelayedExpansion
set "interpreter="
set "preferred=%LOCALAPPDATA%\Python\pythoncore-3.14-64\python.exe"
set "candidate=%preferred%"
call :choose
if defined interpreter goto run
set "candidate=%KIMIPP_PYTHON%"
call :choose
if defined interpreter goto run
for /f "usebackq delims=" %%I in (`"%SystemRoot%\System32\where.exe" python.exe 2^>nul`) do (
    set "candidate=%%I"
    call :choose
)
if defined interpreter goto run
echo Python 3.10+ is required. Set KIMIPP_PYTHON to an absolute python.exe path.
set "result=2"
goto done
:run
"%interpreter%" -B -X utf8 "%~dp0plugins.py" %*
set "result=%errorlevel%"
:done
if "%~1"=="" pause
endlocal & exit /b %result%
:choose
if defined interpreter exit /b 0
if not defined candidate exit /b 0
if not "%candidate:~1,2%"==":\" if not "%candidate:~1,2%"==":/" exit /b 0
if not "%candidate:WindowsApps=%"=="%candidate%" exit /b 0
if not exist "%candidate%" exit /b 0
if exist "%candidate%\" exit /b 0
for %%I in ("%candidate%") do if /i "%%~nxI"=="python.exe" set "interpreter=%%~fI"
exit /b 0
