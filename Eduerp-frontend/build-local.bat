@echo off
REM ============================================================
REM EduERP Build Script - Uses Local Node v24.15.0
REM This script uses Node.js v24.15.0 installed locally
REM DOES NOT affect global Node.js version on your system
REM ============================================================

echo.
echo ======================================================
echo EduERP Frontend Build - Local Node v24.15.0
echo ======================================================
echo.

REM Set local Node path - only for this process
set PATH=%CD%\.node\v24.15.0;%PATH%

REM Verify local Node is being used
echo Checking Node version:
node --version
echo.

REM Verify npm is working
echo Checking npm version:
npm --version
echo.

REM Run the build
echo Starting build...
echo.
npm run build

echo.
echo ======================================================
if %ERRORLEVEL% EQU 0 (
    echo ✓ Build completed successfully!
) else (
    echo ✗ Build failed with error code %ERRORLEVEL%
)
echo ======================================================
echo.
pause
