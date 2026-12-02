# MEDUSA engine source

The current `nasscad_medusa.cpp` is identical to
`../DESKTOP_SOURCE/native/nasscad_medusa.cpp` and the C++ file in
`../DEPLOY_WINDOWS_11_MSVC/Medusa_Engine_MSVC.zip`.

The Windows app starts MEDUSA through an internal pipe. The standalone engine
also supports the local HTTP companion used by the browser edition. Features
include native multithreaded CSG, STEP/IFC processing and geometry repair.

For the standalone MSVC build, extract the Windows bundle and read BUILD.md.
For the desktop build, follow ../DESKTOP_SOURCE/README.md.
The Ubuntu and WSL bundles are historical and were not rebuilt in this update.

NassLab code is AGPL-3.0-only; see ../LICENSE and ../LICENSING.md.
Dependencies retain their licenses; see ../THIRD-PARTY.md.
