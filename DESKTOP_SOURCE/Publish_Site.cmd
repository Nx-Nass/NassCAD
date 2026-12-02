@echo off
rem NASSCAD 4.7.0 - publishes the validated packs: copies them and the AGPL source archive
rem from the release root to ..\5_NASSCAD_SITE and refreshes its SHA256SUMS.txt.
rem Run it after Build_Packs.cmd once the packs are tested.
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0Build_Packs.ps1" -PublishSite
if errorlevel 1 goto :fail
echo.
echo DONE - site folder updated with the packs of the release root.
pause
exit /b 0

:fail
echo.
echo PUBLISH FAILED - see the messages above.
pause
exit /b 1
