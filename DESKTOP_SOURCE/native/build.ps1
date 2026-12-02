# Compatibility entry point; uses the current desktop engine paths.
param(
    [string]$OcctRoot = $env:OCCT_ROOT,
    [string]$ManifoldRoot = $env:MANIFOLD_ROOT,
    [string]$VsDevCmd = $env:VSDEVCMD,
    [string]$TbbRoot = $env:TBB_ROOT
)
$ErrorActionPreference='Stop'
& (Join-Path (Split-Path -Parent $PSScriptRoot) 'electron\build-medusa.ps1') @PSBoundParameters
