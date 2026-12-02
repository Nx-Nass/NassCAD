# NASSCAD 4.7.0 — AGPL release source

Copyright (C) 2026 NassLab — Nasser, France.
SPDX-License-Identifier: AGPL-3.0-only

Original AGPL release (historical): https://github.com/Nx-Nass/NassCAD/releases/tag/v4.7.0-agpl

Current corresponding source archive: https://www.nasscad.com/NASSCAD-4.7.0-AGPL-source.zip

The source archive includes the browser code, Electron shell, MEDUSA C++ source
and build instructions. Dependencies retain their licenses.

Analytics: nasscad-analytics.js loads Google Analytics 4 on www.nasscad.com only.
Local copies and the Windows app ship the same file and never load it.

The OpenSCAD engine (`openscad.wasm`, GPL-2.0-or-later sources) is built from
https://github.com/openscad/openscad at commit 04834adb (2026.07.26) with the
recipe of https://github.com/openscad/openscad-wasm; the build script and the
pinned sources are in `openscad-wasm-build.zip` — see THIRD-PARTY.md.

The full license is included in LICENSE.txt and in license.html for offline reading.

## OpenSCAD native engine for Windows

The Windows desktop app bundles OpenSCAD 2026.07.26 (GPL-2.0-or-later), extracted from the official portable archive. SHA-256 c1146be56daefebc84c8beb1bd911a5f25bcf4c0aca31820cdb2ba689b71c3b6.
Binary https://files.openscad.org/snapshots/OpenSCAD-2026.07.26-x86-64.zip
Corresponding upstream source https://github.com/openscad/openscad/tree/04834adb1ba3c9a6e4160747c91cbadbce9c37b3
The build tree keeps that archive, unmodified, in DESKTOP_SOURCE/openscad-native. This source archive keeps only its
SOURCE.txt and COPYING: to rebuild the Windows packs, extract the contents of the official archive above into that folder.
The browser engine uses WebAssembly.

Browser WebAssembly revision 2026-11-23 uses Emscripten 6.0.5 and CGAL 6.1 with CGAL_ALWAYS_ROUND_TO_NEAREST, triangulated Nef input and exact Minkowski hulls. The source patch, Windows build details and dependency digests are supplied in openscad-wasm-build.zip.
