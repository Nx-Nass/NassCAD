# NASSCAD Windows desktop — current 4.7.0 sources

This folder contains the Electron shell, installer and MEDUSA source for the
current application. Keep it under the repository root with all browser assets.

## Requirements

- Windows x64, Node.js 24, npm and Visual Studio 2022 C++ tools.
- Electron 44.6.0 and electron-builder 26.15.3 (package-lock.json).
- MSVC x64 builds of OCCT 8.0.1, Manifold 3.5.3, oneTBB 2022.2.0 and hwloc 2.11.2.
- The official native OpenSCAD archive described in openscad-native/SOURCE.txt.

## Build and run

1. Run `npm ci` here.
2. Set OCCT_ROOT and MANIFOLD_ROOT to the dependency install directories.
   Set VSDEVCMD if Visual Studio is installed elsewhere. Set TBB_ROOT or pass
   -TbbRoot to electron/build-medusa.ps1 for the dynamic TBB installation.
   Defaults also support the original local OCCT/Manifold build folders.
3. Run `npm run build:medusa`. The output is
   ../Medusa_Engine_MSVC_3.1/Nasscad_Medusa_Engine_3.1.exe. Place its matching
   OCCT, Manifold, TBB, hwloc and MSVC runtime DLLs alongside it. The standalone
   Windows build bundle contains the dependency build instructions.
4. Extract the contents of the official OpenSCAD portable ZIP into
   openscad-native/, keeping SOURCE.txt and COPYING.
5. Run `npm start` for development, `npm run pack` for an unpacked app,
   or `npm run dist` for Setup and Portable. Without a signing certificate,
   set CSC_IDENTITY_AUTO_DISCOVERY=false.

Build_Packs.cmd runs dependency installation, native compilation, packaging
and package content checks. Build_Packs.ps1 refreshes an existing AGPL source
archive and checksum list when they are present. Publish_Site.cmd is a separate
optional local publishing step; it expects a sibling 5_NASSCAD_SITE folder.

Native OpenSCAD binaries, native dependency builds, npm dependencies and dist/
are generated or downloaded locally and excluded from Git. The repository
includes the browser WASM runtime and its libraries, fonts and build recipe.

## Validation

Run `npm run test:ui` after preparing the native engine and dependencies.
It launches an isolated profile under work/ and checks the Start menu, STEP
cache and MEDUSA log rendering. NASSCAD_Benchmark.js and
NASSCAD_Manifold_Audit.js at the repository root are interactive DevTools audits.

## License

Copyright (C) 2026 NassLab — Nasser, France. AGPL-3.0-only.
See ../LICENSE, ../LICENSING.md, ../SOURCE.md and ../THIRD-PARTY.md.
