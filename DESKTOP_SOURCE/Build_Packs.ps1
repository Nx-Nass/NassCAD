# NASSCAD 4.7.0 - post-build step called by Build_Packs.cmd.
# Copies the packs to the release root, checks that they carry the current
# app files and MEDUSA engine, refreshes the AGPL source archive and SHA256SUMS.txt
# (new app modules and new site files are added to them).
# Build_Packs.cmd runs steps 1-4: the release root only. The site folder is updated
# separately, once the packs are validated: Publish_Site.cmd runs step 5 alone (-PublishSite).
param([switch]$PublishSite)
$ErrorActionPreference = 'Stop'
$src  = $PSScriptRoot                        # DESKTOP_SOURCE
$root = Split-Path -Parent $src              # release root
$dist = Join-Path $src 'dist'
$ver  = '4.7.0'

function Hash($p) { (Get-FileHash -LiteralPath $p -Algorithm SHA256).Hash.ToLower() }

# JS modules merged on 24/11/2026 into nasscad-core.js, nasscad-exchange.js and nasscad-ui.js.
# They must no longer ship: DESKTOP_SOURCE\Retire_Old_JS.cmd sends them to the Recycle Bin.
$retiredModules = @('nasscad-medusa-bridge.js', 'nasscad_logs.js',
    'step-declare.js', 'step-import.js', 'ifc-import.js', 'nasscad-io.js', 'step-export.js', 'ifc-export.js', 'step-xcaf.js',
    'nassscript.js', 'nasscad-materials.js', 'nasscad-buildvolume.js', 'nasscad-gens.js', 'nasscad-desktop.js',
    'nasscad-audit-fixes.js', 'nasscad-object-range.js')

# App modules loaded by NASSCAD_V4_7_0.htm (<script src="...">, files next to it),
# plus the files those modules load themselves (OpenSCAD worker and engine loader)
function Get-HtmModules($dir) {
    $htm = Join-Path $dir 'NASSCAD_V4_7_0.htm'
    if (!(Test-Path -LiteralPath $htm)) { return @() }
    $text = [System.IO.File]::ReadAllText($htm)
    return @([regex]::Matches($text, '<script\s+src="([^"?#]+)') | ForEach-Object { $_.Groups[1].Value } |
             Where-Object { $_ -notmatch '[/\\:]' -and (Test-Path -LiteralPath (Join-Path $dir $_) -PathType Leaf) } | Select-Object -Unique) +
           @(@('nasscad-openscad-worker.js', 'openscad.js') | Where-Object { Test-Path -LiteralPath (Join-Path $dir $_) -PathType Leaf })
}

# 1. Packs -> release root
# (no .blockmap: it only serves electron-updater differential updates, which NASSCAD does not use)
$packs = @("NASSCAD-$ver-Setup-x64.exe", "NASSCAD-$ver-Portable-x64.exe")
if (-not $PublishSite) {
    $packed = Join-Path $dist 'win-unpacked\resources\nasscad'
    $stale = @($retiredModules | Where-Object { Test-Path -LiteralPath (Join-Path $packed $_) })
    if ($stale.Count) { throw "Old JS module(s) packed: $($stale -join ', ') - run DESKTOP_SOURCE\Retire_Old_JS.cmd, then Build_Packs.cmd again" }
    foreach ($p in $packs) {
        $f = Join-Path $dist $p
        if (!(Test-Path -LiteralPath $f)) { throw "Missing build output: $f" }
        Copy-Item -LiteralPath $f -Destination (Join-Path $root $p) -Force
        Write-Host "  copied $p ($([math]::Round((Get-Item -LiteralPath $f).Length / 1MB, 1)) MB)"
    }

    # 2. Content check on the unpacked build (same files as in Setup and Portable)
    $res = Join-Path $dist 'win-unpacked\resources'
    $checks = @(
        @{ pack = 'nasscad\NASSCAD_V4_7_0.htm';   tree = 'NASSCAD_V4_7_0.htm' },
        @{ pack = 'nasscad\nasscad-core.js';      tree = 'nasscad-core.js' },
        @{ pack = 'nasscad\nasscad-exchange.js';  tree = 'nasscad-exchange.js' },
        @{ pack = 'nasscad\nasscad-ui.js';        tree = 'nasscad-ui.js' },
        @{ pack = 'nasscad\nasscad-handoff.js';   tree = 'nasscad-handoff.js' },
        @{ pack = 'nasscad\nasscad-openscad.js';  tree = 'nasscad-openscad.js' },
        @{ pack = 'nasscad\nasscad-openscad-worker.js'; tree = 'nasscad-openscad-worker.js' },
        @{ pack = 'nasscad\openscad.wasm';        tree = 'openscad.wasm' },
        @{ pack = 'nasscad\openscad-fonts.zip';   tree = 'openscad-fonts.zip' },
        @{ pack = 'nasscad\openscad-lib-BOSL2.zip'; tree = 'openscad-lib-BOSL2.zip' },
        @{ pack = 'nasscad\openscad-examples.json'; tree = 'openscad-examples.json' },
        @{ pack = 'nasscad\quick-fillet.js';      tree = 'quick-fillet.js' },
        @{ pack = 'nasscad\occt-loader-b64.js';   tree = 'occt-loader-b64.js' },
        @{ pack = 'nasscad\opencascade.wasm.wasm'; tree = 'opencascade.wasm.wasm' },
        @{ pack = 'medusa\Medusa_Internal.exe';   tree = 'Medusa_Engine_MSVC_3.1\Nasscad_Medusa_Engine_3.1.exe' },
        @{ pack = 'openscad-native\openscad.exe'; tree = 'DESKTOP_SOURCE\openscad-native\openscad.exe' }
    )
    # Files that must NOT ship: opencascade.wasm.data.js is the file:// fallback only (the app serves
    # opencascade.wasm.wasm through nasscad://), LISEZMOI.txt is retired
    foreach ($x in @('nasscad\opencascade.wasm.data.js', 'nasscad\LISEZMOI.txt')) {
        if (Test-Path -LiteralPath (Join-Path $res $x)) { throw "Should not be in the pack: $x - check the extraResources filter of package.json" }
    }
    foreach ($c in $checks) {
        $a = Join-Path $res $c.pack; $b = Join-Path $root $c.tree
        if (!(Test-Path -LiteralPath $a)) { throw "Not in the pack: $($c.pack)" }
        if ((Hash $a) -ne (Hash $b)) { throw "Pack copy differs from the source tree: $($c.pack)" }
        Write-Host "  ok  $($c.pack)"
    }
    $exe = Join-Path $root 'Medusa_Engine_MSVC_3.1\Nasscad_Medusa_Engine_3.1.exe'
    $age = (Get-Date) - (Get-Item -LiteralPath $exe).LastWriteTime
    if ($age.TotalHours -gt 2) { throw "MEDUSA engine was not rebuilt by this run (last written $([int]$age.TotalHours) h ago)" }

    # 3. AGPL source archive: every entry refreshed from the current tree
    #    (MEDUSA_SOURCE\ = DESKTOP_SOURCE\native\ ; entries with no file in the tree are kept as they are)
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $zipPath = Join-Path $root "NASSCAD-$ver-AGPL-source.zip"
    if (Test-Path -LiteralPath $zipPath) {
        $zip = [System.IO.Compression.ZipFile]::Open($zipPath, 'Update')
        $n = 0
        try {
            # Native OpenSCAD for Windows = the unmodified official archive (its URL, upstream source and
            # SHA-256 are in DESKTOP_SOURCE\openscad-native\SOURCE.txt): a binary, not source code.
            # Only its two notices stay in the source archive; earlier entries of that folder are removed.
            $nativeKeep = @('DESKTOP_SOURCE/openscad-native/SOURCE.txt', 'DESKTOP_SOURCE/openscad-native/COPYING')
            $purged = 0
            foreach ($e in @($zip.Entries)) {
                $fn = $e.FullName.Replace('\', '/')
                if ($fn -like 'DESKTOP_SOURCE/openscad-native/*' -and $nativeKeep -notcontains $fn) { $e.Delete(); $purged++ }
            }
            if ($purged) { Write-Host "  source archive: removed $purged native OpenSCAD file(s) (official binary archive, see SOURCE.txt)"; $n += $purged }
            foreach ($e in @($zip.Entries)) {
                if ($retiredModules -contains $e.FullName) { $name = $e.FullName; $e.Delete(); $n++; Write-Host "  source archive: removed $name (merged into a bundle)" }
            }
            foreach ($e in @($zip.Entries)) {
                if ($e.FullName.EndsWith('/')) { continue }
                $rel = $e.FullName -replace '/', '\'
                $f = Join-Path $root $rel
                if (!(Test-Path -LiteralPath $f) -and $rel -like 'MEDUSA_SOURCE\*') { $f = Join-Path $src ('native\' + $rel.Substring(14)) }
                if (!(Test-Path -LiteralPath $f)) { continue }
                $s = $e.Open(); $sha = [System.Security.Cryptography.SHA256]::Create()
                $old = ([BitConverter]::ToString($sha.ComputeHash($s)) -replace '-', '').ToLower(); $s.Close()
                if ($old -eq (Hash $f)) { continue }
                $name = $e.FullName; $e.Delete()
                [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $f, $name, 'Optimal') | Out-Null
                Write-Host "  source archive: refreshed $name"; $n++
            }
            # OpenSCAD browser engine, libraries, fonts, examples and build recipe (openscad* at the root),
            # plus the two notices of the native engine (see above).
            $openScadAssets = @(Get-ChildItem -LiteralPath $root -File -Filter 'openscad*' | ForEach-Object { $_.Name })
            $have = @{}
            foreach ($e in $zip.Entries) { $have[$e.FullName.ToLowerInvariant()] = $true }
            $nativeAssets = @($nativeKeep | Where-Object { Test-Path -LiteralPath (Join-Path $root $_) -PathType Leaf })
            foreach ($name in (@(Get-HtmModules $root) + $openScadAssets + $nativeAssets)) {
                if ($have.ContainsKey($name.ToLowerInvariant())) { continue }
                [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, (Join-Path $root $name), $name, 'Optimal') | Out-Null
                $have[$name.ToLowerInvariant()] = $true
                Write-Host "  source archive: added $name"; $n++
            }
            # desktop scripts (electron\*.cjs) not yet in the archive: added under DESKTOP_SOURCE/electron/
            foreach ($cjs in @(Get-ChildItem -LiteralPath (Join-Path $src 'electron') -File -Filter '*.cjs')) {
                $name = 'DESKTOP_SOURCE/electron/' + $cjs.Name
                if ($have.ContainsKey($name.ToLowerInvariant())) { continue }
                [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $cjs.FullName, $name, 'Optimal') | Out-Null
                $have[$name.ToLowerInvariant()] = $true
                Write-Host "  source archive: added $name"; $n++
            }
        } finally { $zip.Dispose() }
        Write-Host "  source archive: $n file(s) refreshed"
    } else { Write-Warning "No $zipPath - source archive not refreshed" }
}

# 4. SHA256SUMS.txt: same file list, hashes recomputed, new files ($add) appended.
#    $sort: the whole list is sorted by name (the site list is; the root list is grouped).
function Update-Sums($dir, [string[]]$add = @(), [bool]$sort = $false) {
    $sums = Join-Path $dir 'SHA256SUMS.txt'
    if (!(Test-Path -LiteralPath $sums)) { Write-Warning "No $sums"; return }
    $out = New-Object System.Collections.Generic.List[string]
    $listed = @{}
    $missing = 0
    foreach ($line in Get-Content -LiteralPath $sums) {
        if ($line -notmatch '^([0-9a-f]{64})  (.+)$') { $out.Add($line); continue }
        $f = Join-Path $dir ($Matches[2] -replace '/', '\')
        $listed[$Matches[2].ToLowerInvariant()] = $true
        if (Test-Path -LiteralPath $f) { $out.Add((Hash $f) + '  ' + $Matches[2]) }
        else { $missing++; Write-Host "  SHA256SUMS: $($Matches[2]) no longer exists, line dropped" }
    }
    $added = 0
    foreach ($name in $add) {
        if ($listed.ContainsKey($name.ToLowerInvariant())) { continue }
        $f = Join-Path $dir $name
        if (!(Test-Path -LiteralPath $f -PathType Leaf)) { continue }
        $out.Add((Hash $f) + '  ' + $name); $listed[$name.ToLowerInvariant()] = $true; $added++
        Write-Host "  SHA256SUMS: added $name"
    }
    if ($sort -and $added) {
        $lines = $out.ToArray()
        $keys = [string[]]@($lines | ForEach-Object { if ($_ -match '^[0-9a-f]{64}  (.+)$') { $Matches[1].ToLowerInvariant() } else { '' } })
        [Array]::Sort($keys, $lines, [StringComparer]::Ordinal)
        $out = [System.Collections.Generic.List[string]]::new([string[]]$lines)
    }
    [System.IO.File]::WriteAllText($sums, ($out -join "`n") + "`n")
    Write-Host "  $sums : $($out.Count) line(s), $added added, $missing dropped"
}
if (-not $PublishSite) {
    Update-Sums $root (@(Get-HtmModules $root) + @(Get-ChildItem -LiteralPath $root -File -Filter 'openscad*' | ForEach-Object { $_.Name }))
    Write-Host "  site folder not updated: run Publish_Site.cmd once the packs are validated"
    return
}

# 5. Site folder (..\5_NASSCAD_SITE next to the release root), -PublishSite only:
#    same packs and source archive, its own SHA256SUMS.txt
foreach ($p in $packs) { if (!(Test-Path -LiteralPath (Join-Path $root $p))) { throw "Missing pack in the release root: $p - run Build_Packs.cmd first" } }
$site = Join-Path (Split-Path -Parent $root) '5_NASSCAD_SITE'
if (Test-Path -LiteralPath $site) {
    foreach ($p in $packs + @("NASSCAD-$ver-AGPL-source.zip")) {
        $f = Join-Path $root $p
        if (Test-Path -LiteralPath $f) { Copy-Item -LiteralPath $f -Destination (Join-Path $site $p) -Force; Write-Host "  site: copied $p" }
    }
    # Standalone MEDUSA engine download: rebuilt from Medusa_Engine_MSVC_3.1 (engine + DLLs),
    # keeping the LICENSE.txt / SOURCE.md / THIRD-PARTY.md notices of the published archive
    $engDir = Join-Path $root 'Medusa_Engine_MSVC_3.1'
    $engZip = Join-Path $site 'Medusa_Engine_3.1.zip'
    if (!(Test-Path -LiteralPath $engZip)) { throw "Missing $engZip (its notices are reused)" }
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $notes = @{}
    $old = [System.IO.Compression.ZipFile]::OpenRead($engZip)
    try { foreach ($e in $old.Entries) { if ($e.Name -in @('LICENSE.txt', 'SOURCE.md', 'THIRD-PARTY.md')) {
        $ms = New-Object System.IO.MemoryStream; $s = $e.Open(); try { $s.CopyTo($ms) } finally { $s.Dispose() }; $notes[$e.Name] = $ms.ToArray() } } }
    finally { $old.Dispose() }
    if ($notes.Count -ne 3) { throw "$engZip lacks its LICENSE.txt / SOURCE.md / THIRD-PARTY.md notices" }
    $tmp = $engZip + '.tmp'
    if (Test-Path -LiteralPath $tmp) { Remove-Item -LiteralPath $tmp -Force }
    $new = [System.IO.Compression.ZipFile]::Open($tmp, 'Create')
    try {
        foreach ($f in @(Get-ChildItem -LiteralPath $engDir -File | Where-Object { $_.Extension -in @('.exe', '.dll') })) {
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($new, $f.FullName, $f.Name, 'Optimal') | Out-Null }
        foreach ($k in $notes.Keys) { $s = $new.CreateEntry($k, 'Optimal').Open(); try { $s.Write($notes[$k], 0, $notes[$k].Length) } finally { $s.Dispose() } }
    } finally { $new.Dispose() }
    Move-Item -LiteralPath $tmp -Destination $engZip -Force
    Write-Host "  site: rebuilt Medusa_Engine_3.1.zip ($([math]::Round((Get-Item -LiteralPath $engZip).Length / 1MB, 1)) MB)"
    $siteFiles = @(Get-ChildItem -LiteralPath $site -File | Where-Object { $_.Name -ne 'SHA256SUMS.txt' } | ForEach-Object { $_.Name })
    Update-Sums $site $siteFiles $true
} else { throw "No 5_NASSCAD_SITE folder next to the release root: $site" }
