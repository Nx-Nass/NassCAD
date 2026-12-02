param(
    [string]$TbbRoot = $env:TBB_ROOT,
    [string]$OcctRoot = $env:OCCT_ROOT,
    [string]$ManifoldRoot = $env:MANIFOLD_ROOT,
    [string]$VsDevCmd = $env:VSDEVCMD
)
$ErrorActionPreference='Stop'
$rootPath=Split-Path -Parent $PSScriptRoot
$enginePath=Join-Path (Split-Path -Parent $rootPath) 'Medusa_Engine_MSVC_3.1'
if (!$TbbRoot) { $TbbRoot=Join-Path $rootPath 'native-deps\tbb' }
if (!(Test-Path -LiteralPath "$TbbRoot\include\tbb\parallel_for.h") -or !(Test-Path -LiteralPath "$TbbRoot\lib\tbb12.lib")) { throw 'Dynamic TBB headers/import library missing. Pass -TbbRoot with an x64-windows installation.' }
Set-Location -LiteralPath $rootPath
New-Item -ItemType Directory -Path (Join-Path $rootPath 'work') -Force | Out-Null
$buildName='medusa-internal-'+[DateTime]::UtcNow.ToString('yyyyMMddHHmmssfff')
$buildObj='work\'+$buildName+'.obj'
$buildExe='work\'+$buildName+'.exe'
$buildLib='work\'+$buildName+'.lib'
$buildExp='work\'+$buildName+'.exp'
if (!$VsDevCmd) { $VsDevCmd='C:\Program Files\Microsoft Visual Studio\2022\Community\Common7\Tools\VsDevCmd.bat' }
if (!(Test-Path -LiteralPath $VsDevCmd)) { throw 'Set VSDEVCMD to the Visual Studio developer environment script.' }
$devcmd=$VsDevCmd
if (!$OcctRoot) { $OcctRoot=Join-Path $env:USERPROFILE 'occt801_msvc\install' }
$occtPath=$OcctRoot
if (!$ManifoldRoot) { $ManifoldRoot=Join-Path $env:USERPROFILE 'manifold35_msvc\install' }
$manifoldPath=$ManifoldRoot
New-Item -ItemType Directory -Path $enginePath -Force | Out-Null
$libs=(Get-ChildItem -LiteralPath "$occtPath\win64\vc14\lib" -Filter '*.lib').FullName
$command='"'+$devcmd+'" -arch=x64 -host_arch=x64 >nul && cl /nologo /std:c++17 /EHsc /O2 /bigobj /MD /utf-8 /DNOMINMAX /I"'+$occtPath+'\inc" /I"'+$manifoldPath+'\include" /I"'+$TbbRoot+'\include" native\nasscad_medusa.cpp /Fo"'+$buildObj+'" /Fe"'+$buildExe+'" /link /IMPLIB:"'+$buildLib+'" '+(($libs|ForEach-Object {'"'+$_+'"'}) -join ' ')+' "'+$manifoldPath+'\lib\manifoldc.lib" "'+$TbbRoot+'\lib\tbb12.lib" ws2_32.lib shell32.lib ole32.lib'
& cmd.exe /d /c $command
if($LASTEXITCODE -ne 0){throw 'Native MEDUSA build failed.'}
# Copy the engine under its existing standalone name; report a locked target.
Copy-Item -LiteralPath (Join-Path $rootPath $buildExe) -Destination (Join-Path $enginePath 'Nasscad_Medusa_Engine_3.1.exe') -Force
foreach($intermediate in @($buildObj,$buildExe,$buildLib,$buildExp)) {
    Remove-Item -LiteralPath (Join-Path $rootPath $intermediate) -Force -ErrorAction SilentlyContinue
}
Write-Host 'MEDUSA engine updated. Rebuild Electron packs and the one-file engine to refresh their bundled copies.'
