@echo off
rem NASSCAD 4.7.0 - full rebuild of the Windows packs:
rem   1. MEDUSA engine (MSVC) from DESKTOP_SOURCE\native\nasscad_medusa.cpp
rem   2. Electron Setup + Portable (electron-builder)
rem   3. copies the packs to the release root, checks their content,
rem      refreshes NASSCAD-4.7.0-AGPL-source.zip and SHA256SUMS.txt
setlocal
cd /d "%~dp0"
set "CSC_IDENTITY_AUTO_DISCOVERY=false"
rem old French-named scripts, replaced by this one
for %%F in (Construire_Packs.cmd Construire_Packs.ps1 Nettoyer_DESKTOP_SOURCE.cmd) do if exist "%%F" del /q "%%F"

echo.
echo === [1/4] npm dependencies
if not exist "node_modules\.bin\electron-builder.cmd" (
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 goto :fail
)

echo.
echo === [2/4] MEDUSA engine (MSVC)
call npm.cmd run build:medusa
if errorlevel 1 goto :fail

echo.
echo === [3/4] Electron packs (Setup + Portable)
if exist "dist" rmdir /s /q "dist"
call npm.cmd run dist
if errorlevel 1 goto :fail

echo.
echo === [4/4] Copy, check, source archive, checksums
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Build_Packs.ps1"
if errorlevel 1 goto :fail

echo.
echo DONE - packs, source archive and SHA256SUMS.txt are up to date in the release root.
pause
exit /b 0

:fail
echo.
echo BUILD FAILED - see the messages above. Nothing after the failing step was done.
pause
exit /b 1
