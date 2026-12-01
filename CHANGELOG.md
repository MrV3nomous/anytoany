# Changelog

## 0.9.4 — Native desktop PDF-to-Word conversion

- Added Windows desktop PDF → DOCX and legacy DOC outputs through the LibreOffice Writer PDF Import filter.
- Added a separate scanned PDF → OCR DOCX route using the existing English PDF.js/Tesseract browser worker and native LibreOffice document writer, with explicit size/page limits and layout-loss messaging.
- Added runtime capability detection so the Word targets appear only when the local or bundled LibreOffice engine is available.
- Added a pinned, SHA-256-verified LibreOffice 26.8.3 Windows x64 preparation step and included its runtime in Windows desktop packages.
- Added a disk-backed native conversion path with source validation, isolated LibreOffice profiles, output staging, cancellation and output-folder integration.
- Extended the CLI document conversion command to accept PDF sources for DOCX and DOC targets.
- Documented layout-reconstruction limits and distinguished selectable-text PDF import from OCR-based flowing-text DOCX output.

## 0.9.4 — EPUB text exports and grouped Office consistency

- Added browser EPUB reading-order extraction to TXT, Markdown, HTML and text-based PDF for non-DRM EPUB packages with readable XHTML spine items.
- Kept other e-book containers explicitly inspection-only in the browser; CLI Calibre remains the route for other supported non-DRM e-book formats.
- Standardised DOCX and ODT/OTT browser target IDs so compatible office groups can share batch output selections while remaining separately grouped by source extension.
- Added ODT handling for implicit single spaces as well as counted OpenDocument spaces.
- Expanded browser-catalogue regression coverage for EPUB, DOCM/PPSX targets and separate DOCX/ODT/PPTX/PPTM groups.
- Corrected Simple-mode EPUB output preferences and updated the in-app capability matrix, README and conversion matrix.

## 0.9.3 — Wider document and table exports

- Added browser ODT/OTT extraction to TXT, Markdown, semantic HTML and text-based PDF using the OpenDocument content XML stream.
- Added PDF selectable-text export to Markdown in the browser and CLI; HTML/Markdown outputs remain text-oriented and do not reproduce PDF layout.
- Added Markdown table exports for browser and CLI spreadsheet/data inputs.
- Extended CLI DOCX exports to Markdown and PPTX/PPTM/PPSX slide outlines to Markdown, HTML and text-based PDF; added Poppler-backed PDF-to-Markdown/HTML.
- Updated the browser capability index, conversion matrix and regression tests for the additional routes.

## 0.9.2 — Multi-output selection polish and expanded subtitle workflows

- Added a visible per-file remove control in Simple and Advanced modes, kept page-wide drag-and-drop active after the initial upload, and removed the upload panel while the queue contains files.
- Expanded per-file output selection with a styled Advanced search field; batch, group and per-file output choosers remain multi-select buttons rather than dropdowns.
- Kept automatic input grouping, shared compatible batch outputs, per-file overrides and a subtle expandable source-to-output index in the footer.
- Expanded browser subtitle conversion to SRT/VTT/ASS/SSA/SBV/TTML/DFXP inputs and SRT/VTT/ASS/TXT outputs when cue timing is parseable; binary and paired subtitle formats remain inspection-only.
- Added tests for the expanded subtitle format coverage and kept unsupported font, CAD and 3D routes explicitly unimplemented until specialist engines are integrated.

## 0.9.1 — Multi-output workspace and richer document exports

- Reworked output selection into multi-select format chips across batch, group and individual-file scopes; per-file selections can override group defaults and reset to inherited outputs.
- Made file removal consistently visible in Simple and Advanced modes, removed the large upload panel once files are queued, and retained page-wide drag-and-drop for adding more files.
- Added a subdued expandable source/output format index in the footer and conversion counts that show both files and output jobs.
- Added browser PDF-to-HTML text extraction, DOCX-to-Markdown, PPTX-to-Markdown/HTML/text-PDF outlines, spreadsheet-to-XLS and text-PDF reports, and embedded video subtitle extraction to SRT/VTT.
- Kept visual/page layout loss explicit for text-based document exports; no unsupported or planned font, CAD or 3D conversion is presented as implemented.

## 0.9.0 — Universal workspace, media and text extraction

- Added Simple and Advanced browser workspace modes. Simple mode reduces visible controls while Advanced retains batch selection, searchable targets and processing settings.
- Added browser FFmpeg WebAssembly audio/video transcoding, video-to-audio extraction, frame ZIP export, animated GIF and audio waveform PNG output.
- Added browser DOCX to TXT/HTML/text-PDF, PPTX slide text extraction, XLS/XLSX/XLSM/ODS/CSV/TSV/JSON table conversion and SRT/VTT subtitle conversion.
- Added browser image OCR and scanned-PDF OCR using Tesseract.js, plus a diagnostic TXT inspection fallback for unsupported/unknown binary files.
- Added CLI `convert` and `text` commands for one-command cross-family routing, semantic extraction where an engine exists, media metadata, archive listings and binary inspection.
- Added CLI SheetJS conversions among XLSX/XLS/ODS/CSV/TSV/JSON/HTML/TXT, audio waveform export and subtitle conversions/extraction. Legacy XLS output uses the BIFF8 writer.
- Added a source-to-target conversion matrix documenting exact browser and CLI capabilities, file limits and known exclusions. Corrected FFmpeg WebAssembly asset imports for Vite ESM builds and documented the FFmpeg core licence separately from its JavaScript wrapper.
- Kept source files local. OCR model data and application codec bundles may be downloaded as application/model assets; selected files are not sent to AnyToAny.

## 0.8.0 — Browser/PWA grouped format workspace

- Reworked the browser workspace around mixed-file groups split by functional family and input format.
- Added independent output-format selection and conversion actions for each compatible group.
- Added cross-group batch output selection when groups share a real conversion target, including tabular data inputs.
- Added searchable output-format controls for large runtime image-codec catalogues.
- Added MIME-based classification for extensionless or unfamiliar filenames when the browser provides a useful MIME type.
- Kept browser-only routes capability-gated; desktop-required formats are clearly identified rather than presented as working browser conversions.
- Continued local-only conversion, worker-based processing, explicit downloads and application-code-only PWA caching.

## 0.3.0 — Format coverage and responsive processing

- Expanded the shared input-format catalogue with JPEG 2000, JPEG XL, PNM/PAM, FITS, Radiance HDR, OpenEXR, optional camera RAW, ImageMagick-backed raster and DICOM, and OpenSlide whole-slide families.
- Added runtime codec detection so the terminal folder scanner only accepts optional formats exposed by the installed Sharp/libvips build.
- Moved browser image decode, resize and encode work to a dedicated Web Worker using `OffscreenCanvas`.
- Kept HEIC/HEIF decoding lazy-loaded inside the worker.
- Moved batch ZIP packaging to a Web Worker.
- Added batch cancellation, per-file failures, sequential conversion, memory-aware pixel limits and retained-output limits.
- Added Halder Digital Studio and Soumik Halder text attribution to the browser and terminal interfaces.
- Added BMP/DIB decoding and GIF output to the terminal engine.
- Clarified that format coverage depends on browser and local codec availability; no universal codec supports every proprietary or specialist format.

## 0.4.0 — Universal conversion foundation

- Added a shared, cross-family format catalogue covering images, video, audio, PDF, office documents, spreadsheets, presentations, archives, disk images, e-books, subtitles, structured data, fonts, 3D and CAD. The browser image picker and CLI now derive their image-format inventory from the same source. Expanded the ImageMagick-oriented image list with additional specialist raster, raw and exchange formats.
- Added an explicit conversion-route graph so incompatible file families are not presented as arbitrary all-to-all conversions.
- Added `image` CLI command backed by the installed ImageMagick coder table for expanded image-to-image formats; `image formats` shows runtime read/write capability.
- Added `media` CLI workflows for video-to-video, video-to-audio and audio-to-audio conversions using FFmpeg/FFprobe, with an expanded set of common video/audio output containers and opt-in `--probe-all` for files with unusual or missing extensions.
- Added `archive` CLI workflows for extraction, archive creation, archive repacking and ISO creation with xorriso. Added path traversal/link checks and extraction size/count limits.
- Added LibreOffice document conversion, Poppler PDF text/page export, pdf-lib image-to-PDF and PDF merge/split, and Calibre e-book conversion commands.
- Added FFmpeg video frame extraction into JPEG/PNG sequences.
- Added `catalog` and `engines` CLI commands for route discovery, JSON catalogue export and optional engine detection, including separate FFprobe and Poppler renderer checks.
- Documented browser support as image-focused for this release; video/audio/archive/document browser adapters remain staged work.
- Updated privacy documentation to distinguish no cloud storage from OS temporary scratch files used by local processing engines.

## [0.5.0] - Browser/PWA universal workspace

- Replaced the image-only browser queue with a mixed-file workspace grouped by conversion family and browser/desktop capability.
- Added per-group output selection, per-file selection, group-wide batch conversion and a convert-selected-groups action.
- Added browser image outputs for JPEG, PNG, WebP, AVIF (when the browser encoder is available), single-frame GIF, TIFF, BMP, PPM and PDF.
- Added image-to-PDF conversion, PDF re-save, selectable-text extraction and PDF page export to PNG/JPEG ZIP bundles.
- Added browser archive repackaging between ZIP, TAR and TAR.GZ with path sanitisation and decompression-bomb safety limits.
- Added simple text/markup conversions and CSV/TSV/JSON transformations.
- Added capability-probed browser-native audio/video transcoding through MediaRecorder where the browser exposes a compatible decoder and encoder.
- Added a local-only mixed-file queue, per-file errors, output size guardrails, duplicate-safe result ZIPs and responsive layout.
- Formats requiring external codecs or specialist desktop applications remain clearly identified as desktop-engine routes instead of being offered as false browser capabilities.

## 0.6.0 — Expanded browser image codec and grouped conversion workspace

- Added `@imagemagick/magick-wasm` as a lazy-loaded browser WebAssembly image engine; output selectors are built from the codecs' runtime read/write capabilities instead of a fixed PNG/JPEG/WebP list.
- Grouped mixed files by both functional family and detected input format, with individual output selection for each group.
- Added family-level batch output controls when multiple input-format groups share a compatible output route.
- Expanded browser image outputs to the actual image writers in the WebAssembly build, including specialised raster and modern formats when those codecs are available.
- Added HEIC/HEIF fallback normalisation through the existing local HEIC decoder where the WebAssembly build does not read HEIC directly.
- Added PDF-page export to the runtime-detected image output formats, bundled in a ZIP; retained PNG/JPEG fallback routes.
- Added preserve/strip metadata setting for the ImageMagick worker path, plus explicit first-frame/page messaging for animated and multi-page images.
- Kept the WASM and worker code lazy-loaded and excluded large codec assets from service-worker precaching; runtime cache is for app code only, never user files.
- Added tests for runtime image target capability detection, per-format input grouping, PDF page format targets and grouped output selectors.

## 0.7.0 — Browser/PWA grouped format conversion

- Reworked browser target discovery to use the local ImageMagick WebAssembly codec read/write catalogue for image-to-image outputs and PDF-page image outputs.
- Added per-input-format conversion groups for mixed uploads, with separate output selection and convert actions for each group.
- Added common-output batch application across compatible groups; spreadsheet and structured-data groups now share table-conversion batch choices.
- Kept non-browser routes visible as desktop-required rather than advertising unsupported browser conversions.
- Added lazy, worker-based image codec loading and isolated large codec/PDF chunks from the initial PWA precache.
- Clarified browser privacy: application code/WASM may be cached; user files and conversion results are not placed in the service-worker cache.
