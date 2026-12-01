# Third-party components and licences

AnyToAny's own source code is offered under the MIT License. Dependencies and locally installed engines retain their own licences and notices.

## npm dependencies

- Sharp — Apache-2.0. Image processing engine for the terminal environment.
- heic-convert — ISC. HEIC/HEIF decoding adapter for the terminal environment. Its dependency chain includes heic-decode and libheif-js; libheif-js is LGPL-3.0.
- heic-to — LGPL-3.0. HEIC/HEIF decoding adapter for browser conversion. It uses libheif (LGPL-3.0).
- React and React DOM — MIT.
- Commander — MIT.
- fflate — MIT.
- Vite, TypeScript, vite-plugin-pwa and Vitest — see the licence files distributed with each package.
- libvips — LGPL-2.1-or-later; used by Sharp and exposes optional format loaders depending on the build configuration.
- bmp-js — MIT. BMP/DIB decoder adapter used by the terminal environment.
- Mammoth — BSD-2-Clause. Local DOCX text extraction and HTML conversion.
- **SheetJS Community Edition (`xlsx`) 0.20.3** — Apache-2.0. Installed from the official SheetJS CDN distribution rather than the outdated npm registry release. Used for local spreadsheet, delimited-text and JSON table conversion. See [SheetJS installation documentation](https://docs.sheetjs.com/docs/getting-started/installation/).
- Tesseract.js — Apache-2.0. Browser-side OCR; its trained language data is obtained separately on first use.
- `@ffmpeg/ffmpeg` — MIT. JavaScript wrapper for the browser FFmpeg runtime.
- `@ffmpeg/core` — GPL-2.0-or-later. FFmpeg WebAssembly codec core used for browser audio/video conversion. The browser core and its GPL terms are separate from the native Windows FFmpeg runtime described in `licenses/FFMPEG-DISTRIBUTION.md`.
- **Bundled Windows FFmpeg / FFprobe** — the Windows x64 desktop package downloads the `LGPL shared` variant from FFmpeg-Builds at packaging time. The archive SHA-256 is checked against the upstream release checksum file. The exact runtime revision and configure output are written to `resources/ffmpeg/BUILD_INFO.txt` and included with the application. See `licenses/FFMPEG-DISTRIBUTION.md` and `licenses/LGPL-2.1.txt`; corresponding source materials for the exact release must accompany the public distribution.
- **Bundled Windows LibreOffice 26.8.3 runtime** — MPL-2.0 and additional licences/notices for included components. The runtime is extracted from the official Windows x64 MSI at packaging time. Retain all upstream notices and provide the corresponding source materials required by the applicable licences; see `licenses/LIBREOFFICE-DISTRIBUTION.md`.

## Optional local tools (not bundled by AnyToAny)

- FFmpeg / FFprobe — LGPL or GPL depending on build configuration and enabled libraries. Users should review the licence of the exact build they install.
- 7-Zip — LGPL with unRAR-related licensing restrictions; AnyToAny uses it as an external executable and does not bundle it.
- ImageMagick — ImageMagick License; delegates may have separate licences.
- Poppler — GPL-2.0-or-later.
- Calibre — GPL-3.0.
- xorriso — GPL-3.0-or-later.
- Ghostscript, native Tesseract, Blender, FontForge, qpdf and MuPDF may be used by optional or future adapters; each has its own licence and is not bundled in this release.

When packaging or redistributing AnyToAny, retain relevant third-party licence notices and comply with each component's terms. In particular, review LGPL/GPL obligations for HEIF, FFmpeg WebAssembly core, the bundled LibreOffice runtime and any optional engines before redistributing a bundled build. This notice is informational, not legal advice.

## Browser/PWA conversion additions in v0.5.0

- **PDF.js (`pdfjs-dist`)** — Apache License 2.0. Used for local PDF text extraction and page rendering in a dedicated worker.
- **UTIF.js (`utif`)** — MIT License. Used for TIFF decode/encode in the browser worker.
- **gifenc** — MIT License. Used for single-frame GIF encoding in the browser worker.
- **fflate** — MIT License. Used for local ZIP/TAR/GZIP operations and downloadable result bundles.
- **pdf-lib** — MIT License. Used for image/text PDF creation and PDF re-saving.

## Additional browser/PWA image engine in v0.6.0

- **`@imagemagick/magick-wasm`** — Apache License 2.0 for the WebAssembly package. It runs ImageMagick locally in a browser worker and exposes the actual compiled format read/write capabilities. The underlying ImageMagick project and included components may carry separate licence notices; retain upstream package notices and review the exact installed package distribution before redistributing a bundled application.
