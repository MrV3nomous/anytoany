# AnyToAny 0.9.4 — Final hardening audit

## Scope and architecture

This pass uses the uploaded `anytoany(1).zip` as the authoritative source snapshot. The existing architecture is retained: browser and Electron renderer conversions use local browser/WASM workers; the CLI uses local native tools and libraries. The shared format catalogue and conversion-route definitions remain the capability contract. The hosted API gateway, authentication, cloud job queue, storage and billing are intentionally outside this release.

The format matrix remains explicit. Only implemented and engine-dependent routes are represented as available; font, 3D and CAD families remain inspection-only. Actual codec/delegate availability depends on the browser build or installed native engine.

## Changes in this pass

- Added one shared browser conversion scheduler so the universal worker, FFmpeg worker and ZIP packaging worker do not run heavy conversion tasks concurrently.
- Hardened browser worker request lifecycle, cancellation generation checks, error handling and worker cleanup.
- Gave FFmpeg virtual-filesystem inputs, outputs and frame sequences unique job names; added listener cleanup, file cleanup, bounded outputs and worker reset after detected WASM/runtime failures.
- Added device-aware input, output, pixel, archive, PDF, spreadsheet and retained-result limits.
- Added structural ZIP validation before decompression, including path traversal checks, duplicate path checks, entry/count/size/ratio limits, local/central header consistency, overlap checks and signed/unsigned data-descriptor validation.
- Added presentation relationship ordering so PowerPoint text extraction follows the order recorded in the presentation instead of sorting filenames.
- Added staged CLI outputs and guarded commits to protect source files and existing destination files from failed conversions. Added deterministic duplicate-name handling for batch outputs.
- Corrected native video-to-GIF stream mapping so audio is not sent to a GIF muxer. Added output limits and staging to native media operations.
- Added resource limits to the legacy ImageMagick CLI path and aligned dimensions to 16,384 pixels.
- Added additional safeguards to PDF, archive, text, spreadsheet, presentation and e-book processing paths.
- Added regression tests for browser queue serialization, staged CLI output behavior, ZIP structure/data descriptors and presentation slide order.
- Hardened Electron asset serving against symlink escapes, restricted redirects as well as navigation, and tightened the app content-security policy.
- Added CI jobs for the Node-based checks and Windows desktop packaging.
- Removed ordinary source-code comments. Required TypeScript reference directives and legal/licence materials are retained.

## Verification performed in this environment

- TypeScript/TSX/JS syntax parse: 45 source, desktop, test, build and workflow code files, zero parse diagnostics.
- Electron main, preload and development JavaScript syntax checks: passed.
- Strict TypeScript check for the new shared queue, presentation-order utility and staged-output utility: passed.
- Staged-output smoke tests: new-file commit, overwrite refusal, valid replacement, and duplicate batch names passed.
- Native FFmpeg smoke tests against generated fixtures: 12 advertised video outputs and 15 advertised audio outputs completed; GIF output contained video only.
- Native ImageMagick smoke tests against generated fixtures: JPEG, WebP, AVIF, GIF, TIFF and BMP outputs were generated and identified successfully.
- ZIP signed and unsigned data-descriptor examples were validated independently.
- The code-comment scan found only the two required TypeScript `/// <reference ... />` compiler directives; no ordinary source comments remain.

## Not verified here

The supplied archive did not include an installed dependency tree. The environment could not reach the package registry, and the package binaries for Biome, Vitest, Vite, Electron Builder and several npm dependencies were unavailable. Therefore, the following full project checks could not be completed here:

- `npm ci`
- `npm run check`
- `npm test`
- `npm run build`
- `npm run desktop:pack`

The native environment also did not contain 7-Zip, Calibre or xorriso, so those optional-engine routes were not exercised here. Browser WASM conversion, Electron runtime behaviour, Windows installer/AppX deployment, Store certification and real-device memory behaviour require execution on the target platforms.

## Required release-candidate verification

Run these commands from the project root on a clean machine with Node.js 22.12 or newer and npm 10.8 or newer:

```powershell
npm ci
npm run check
npm test
npm run build
npm run desktop:pack
```

Then test the packaged desktop app on a clean Windows machine. Verify browser/PWA operation in current Chromium and Firefox, and test representative files from every implemented conversion family, including malformed files, large-but-within-limit files, batch files with duplicate basenames, cancellation between jobs, existing-output overwrite protection, and engine-unavailable scenarios. Run Windows App Certification Kit and a real AppX install test before Store submission.

## Release assessment

This package is a hardened release candidate, not a mathematical guarantee that no defects remain. Full dependency-backed checks, Windows packaging/install testing, optional-engine testing and real-device regression testing are still required before calling the release production-certified.

## Second pass — high-volume browser batches

This pass adds explicit 10,000-file batch handling. It does not promise that every 10,000-file workload can finish regardless of output size, browser quota, device memory, available disk space or codec support.

- The browser admission policy is isolated in `src/web/batch-policy.ts` and is covered by a dedicated test. It accepts up to 10,000 entries, with a 75 MiB individual source limit, 10 GiB combined source limit and 50,000 selected output-job limit.
- Duplicate `File` objects are no longer collapsed by the weak combination of filename, size and modification timestamp. Every selected entry receives a unique queue identity. Export naming still disambiguates repeated output names.
- The conversion loop awaits each heavy conversion and storage write before starting the next file/output. Universal conversions, FFmpeg conversions and ZIP packaging share the same browser conversion scheduler.
- Queue status and output metadata are committed in batches of 100 items. Progress updates are throttled to 500 ms. Derived queue totals and selection counts are memoized so progress renders do not repeatedly scan all 10,000 queue entries.
- File cards are paged in groups of 50. Image/audio/video previews are disabled for large queues and only a small number of lightweight previews are loaded for small queues.
- Converted Blob data is kept in IndexedDB, not React state. Storage persistence is requested where supported, browser quota estimates are cached briefly, and each output write is checked against a safety reserve. A storage-quota failure stops the batch cleanly; completed results remain in storage and unprocessed items are not left permanently marked as converting.
- IndexedDB deletion is split into 500-key transactions with event-loop yields. Stale-output retention is seven days to reduce the risk of a second tab pruning outputs from a long-running batch.
- Folder export reads one output Blob at a time and streams it to the chosen directory. ZIP export reads IndexedDB blobs as streams and writes directly to a user-selected file from a dedicated worker where File System Access is available. The in-memory ZIP fallback has conservative device-aware limits of 32 MiB, 64 MiB or 128 MiB. ZIP creation supports up to 50,000 entries.
- The worker receives only output metadata and a serializable file handle, not an array containing every output Blob. File-system handles are serializable and are available in dedicated workers in supported browsers.
- Ordinary code comments remain removed. The two Vite TypeScript reference directives and legal/licence attribution material are retained because they are functional or legally required.

### Second-pass checks performed

- Batch admission smoke test: accepted exactly 10,000 1 KiB file entries, rejected the 10,001st, and rejected per-file and aggregate-byte-limit violations.
- Scheduler stress smoke test: queued and completed 10,000 tasks with a measured maximum of one active task.
- Strict TypeScript check using the available global TypeScript compiler for `batch-policy.ts`, `result-store.ts`, `conversion-queue.ts`, `zip-client.ts` and `zip.worker.ts`; a minimal local ambient declaration was used for the unavailable `fflate` dependency solely to check worker TypeScript structure.
- The new batch-policy and storage modules compile with strict and no-unused checks.
- Source syntax and code-comment scans completed separately from the full dependency-backed test/build pipeline; only the required TypeScript reference directives remain.

### High-volume limitations that remain explicit

- 10,000 files is the maximum queue count, not a guarantee that any arbitrary 10,000-file workload fits in browser storage. The browser may have much less storage available than the combined source size, and outputs can be larger than their sources.
- When IndexedDB storage is exhausted, the app stops rather than dropping or overwriting earlier results. The user must export/remove results or use a smaller batch.
- On browsers without the File System Access API, large ZIP downloads above the in-memory cap are rejected with an explanation. Individual output downloads remain available; for very large exports, use a supported Chromium browser's Save to folder action.
- This environment does not provide a fully installed npm dependency tree or a browser automation runtime. A real end-to-end browser run with 10,000 physical files, actual IndexedDB quota exhaustion, browser-tab suspension, and a Windows desktop package has not been performed here. Run the full CI and platform test matrix before release.

## Additional second-pass memory and UI hardening

- The shared scheduler now identifies the active worker engine and runs that engine's cleanup handler before switching to another. This terminates the inactive universal conversion worker or FFmpeg worker so their WebAssembly heaps do not remain resident together after sequential use.
- The scheduler has a hard ceiling of 50,000 active-plus-queued tasks. The application itself submits conversion work sequentially and the selected-output policy also caps a batch at 50,000 output jobs.
- The workspace now paginates both group cards and file cards: no more than 10 groups and 50 file cards per group are mounted at once. Users can navigate all pages; the complete queue remains eligible for batch conversion. Unlisted file types are grouped by detected family, or into one unknown-format group, to avoid thousands of one-file groups for arbitrary extensions.
- Queue and output identifiers include collision-resistant tokens, with monotonically increasing fallback sequences when `crypto.randomUUID()` is unavailable.
- Text and subtitle input limits scale with reported device memory. CSV/TSV parsing bounds rows, columns and total cells; JSON/JSONL parsing bounds records, structural tokens and nesting; subtitle parsing bounds cue and line counts before creating large intermediate arrays. JSONL output uses compact serialization to avoid unnecessary whitespace expansion.
- Spreadsheet ZIP packages are validated against a device-aware expanded-size limit before the workbook parser is invoked.
- ZIP worker IndexedDB opening now closes a connection if an `onblocked` rejection is followed by a late successful open. ZIP entry-name byte estimation reuses one encoder.

### Additional verification

- Strict TypeScript/no-unused check passed for the queue, result store, browser and media conversion clients, ZIP client/worker, batch policy, browser catalogue and core format/ZIP/presentation utilities. Minimal ambient declarations were supplied for packages unavailable in this environment; this is not a substitute for the full project typecheck against the lockfile dependencies.
- Engine transition smoke test verified that the inactive engine cleanup executes before the next engine begins, while consecutive tasks for the same engine do not repeatedly tear it down.
- Scheduler smoke test verified 10,000 queued tasks completed sequentially, maximum simultaneous active tasks was one, and browser batch admission accepts exactly 10,000 entries while rejecting the 10,001st and invalid size totals.
- Source syntax parsing now covers 45 TypeScript/JavaScript files with no parse diagnostics. Electron main, preload and development entrypoints pass `node --check`.

### Operational meaning of a 10,000-file batch

A selection of 10,000 small files can be admitted and processed without launching 10,000 simultaneous conversions or mounting 10,000 file cards. Each output is persisted before the next output begins. The browser queue accepts at most 10,000 source files, 75 MiB per source file, 10 GiB aggregate source bytes and 50,000 output jobs. Browser conversion itself remains subject to each format's smaller per-engine file, expanded-data, page, pixel and output limits. When storage becomes unavailable, the batch stops and already completed results remain stored; it does not promise that all possible 10,000-file combinations will fit the user's browser quota or disk.

The 10,000-entry admission and scheduler stress tests are automated smoke tests, not a full end-to-end browser test with 10,000 physical files, real output conversion and quota pressure. A real device/browser batch test and Windows packaging test remain release gates.

## Native Windows media integration — release-candidate work

- The Windows desktop queue uses a separate admission policy from browser/PWA processing. It keeps the 10,000-file count guard and safe integer accounting but does not reuse the browser's 75 MiB per-file limit.
- Original filesystem paths are resolved in the Electron preload with `webUtils.getPathForFile()` and sent only to the trusted main process. The renderer does not receive a path or full-file buffer.
- Native FFmpeg/FFprobe work runs in the main process, reads source files from disk, writes to a staging folder under `Downloads/AnyToAny`, then commits completed outputs to unique final paths. Results cross IPC as metadata, not large Blob payloads.
- Media conversion supports progress events, process-tree cancellation, source-change detection, disk-space checks, staged output cleanup and lazy thumbnails. Thumbnail tasks are queued with bounded concurrency.
- Browser/PWA 75 MiB input limits and WebAssembly memory safeguards remain unchanged. Large desktop media is not sent through the browser FFmpeg worker.
- A Windows x64 LGPL shared FFmpeg runtime is prepared at desktop packaging time. The archive is checked against the upstream release checksum; the packaged runtime includes the EXE/DLL set and a build manifest. The `LGPL shared` designation and configure-flag check are not a complete licence audit. Review the exact codec/dependency list and make corresponding sources/licence texts available before public distribution.

### Not yet verified for this native integration

- This source-only workspace cannot execute Windows FFmpeg or build/install the Windows Electron/AppX package. `scripts/prepare-ffmpeg.mjs`, FFmpeg DLL loading, FFprobe on large user files, 2.34 GB video conversion, cancellation under load, multi-file scheduling, output validation and Windows AppX/WACK deployment must be tested on the Windows release machine.
- Native media outputs are saved under the user's Downloads `AnyToAny` folder and the UI reveals the file/folder. They are not copied into browser IndexedDB.
- The native desktop integrations now cover audio/video media plus PDF → DOCX/DOC through the bundled LibreOffice Writer PDF Import filter. Large images, other PDF operations, Office documents, archives and e-books still use their existing browser/CLI paths; the desktop UI must not imply that these other families now have unlimited native processing.
- PDF-to-Word was smoke-tested in this source environment against a generated selectable-text fixture: DOCX and DOC files were created, the DOCX ZIP structure and editable text were verified, and LibreOffice reopened the DOCX. Windows MSI extraction, resource discovery in an installed AppX package, Windows PDF/Word rendering fidelity and clean-machine Store deployment remain release gates.
- The PDF-to-Word route does not OCR scanned page images or reproduce the original document's semantic structure. It may create positioned editable text boxes, and complex layouts require manual review.

## Scanned PDF OCR → DOCX update

- Added a distinct Windows desktop target for OCR-based conversion of scanned PDFs to editable flowing-text DOCX.
- Reuses the existing PDF.js/Tesseract.js worker for English recognition, then passes only the bounded recognized text (not the PDF bytes) to the native LibreOffice HTML-to-DOCX writer.
- Enforces the existing browser OCR limits of 75 MiB per PDF and 50 pages, plus a 16 MiB recognized-text cap.
- Allows the active PDF OCR worker to be terminated when the user cancels the batch.
- The route does not reconstruct original page layout, tables, images or columns; output requires proofreading.
- A generated two-page OCR text fixture was converted to DOCX; ZIP integrity, extracted document text, and an explicit Word page-break element were verified.
