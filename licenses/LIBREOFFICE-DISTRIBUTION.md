# Bundled LibreOffice runtime

The Windows x64 desktop packages include the LibreOffice 26.8.3 runtime in `resources/libreoffice`. The build preparation script downloads the official MSI, verifies its SHA-256 checksum, extracts the MSI with Windows Installer administrative extraction, and copies the application directory into the package resources.

Pinned runtime:

- Version: LibreOffice 26.8.3
- Architecture: Windows x64
- Official MSI: https://download.documentfoundation.org/libreoffice/stable/26.8.3/win/x86_64/LibreOffice_26.8.3_Win_x86-64.msi
- SHA-256: `0E6918C273EABBDBBD800EE0DACBBF130A14C13C2E4CEC861B06DD59E015BF94`
- PDF import filter: `writer_pdf_import`
- Upstream licensing: https://www.libreoffice.org/about-us/licenses/
- Upstream source: https://git.libreoffice.org/core/

LibreOffice is distributed under MPL-2.0 together with additional licences for included components. This file is not a complete component-by-component licence inventory and is not legal advice. Before publishing a Windows package, verify the extracted runtime's upstream notices and provide the precise corresponding source materials required by the applicable licences. Publish the source and notices alongside the application release.
