@echo off
rem Keeps in DESKTOP_SOURCE only what Build_Packs.cmd needs.
rem Everything else is DELETED (build outputs dist\ and work\ included).
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -Command ^
 "$ErrorActionPreference='Stop'; $src=(Get-Location).Path; " ^
 "$keep=@('Build_Packs.cmd','Build_Packs.ps1','Publish_Site.cmd','Clean.cmd','package.json','package-lock.json','node_modules','native-deps','openscad-native'," ^
 "'electron\main.cjs','electron\preload.cjs','electron\supervisor.cjs','electron\medusa-pipe.cjs','electron\openscad-native.cjs','electron\build-medusa.ps1'," ^
 "'installer\installer.nsh','installer\header.bmp','installer\sidebar.bmp','native\nasscad_medusa.cpp');" ^
 "$n=0; foreach($e in Get-ChildItem -LiteralPath $src -Force){" ^
 "  if($keep -contains $e.Name){continue}" ^
 "  if($e.PSIsContainer -and ($keep | Where-Object { $_ -like ($e.Name+'\*') })){" ^
 "    foreach($c in Get-ChildItem -LiteralPath $e.FullName -Force){ $rel=$e.Name+'\'+$c.Name; if($keep -contains $rel){continue};" ^
 "      if($c.Name -eq 'Clean.cmd'){continue}; Remove-Item -LiteralPath $c.FullName -Recurse -Force; Write-Host ('  deleted '+$rel); $n++ }" ^
 "    continue }" ^
 "  if($e.Name -eq 'Clean.cmd'){continue}; Remove-Item -LiteralPath $e.FullName -Recurse -Force; Write-Host ('  deleted '+$e.Name); $n++ }" ^
 "$miss=$keep | Where-Object { -not (Test-Path -LiteralPath (Join-Path $src $_)) }; foreach($m in $miss){ Write-Warning ('missing: '+$m) };" ^
 "Write-Host ''; Write-Host ($n.ToString()+' item(s) deleted')"
if errorlevel 1 (echo CLEANUP FAILED & pause & exit /b 1)
pause
