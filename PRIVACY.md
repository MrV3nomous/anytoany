# Privacy model

AnyToAny is designed for local-first processing. It does not include a conversion server or file-upload endpoint.

- The browser app does not upload selected files to an AnyToAny service. Browser originals and converted results are held in the active page session. The app does not deliberately write user files to localStorage, IndexedDB or the service-worker cache.
- Browser image, PDF, archive, spreadsheet, OCR and media processing runs in dedicated Web Workers where supported. Application code, worker bundles and ImageMagick/FFmpeg WebAssembly assets may be cached as application assets; user files are not deliberately written to service-worker caches or IndexedDB.
- Browser OCR uses Tesseract.js. Its language model is downloaded on first use from the configured model source. The selected image or PDF pages are processed in the browser worker; source files are not uploaded to the model host or AnyToAny.
- Terminal and future native desktop adapters invoke tools installed on the user's machine. Outputs are written only to explicitly selected destinations. Source files are not intentionally modified.
- Some local engines use OS temporary storage for processing. Archive repacking uses a temporary working directory and removes it after processing; TAR-compression staging uses an OS temporary directory and removes it after processing; LibreOffice uses a temporary profile. Native engines may maintain their own scratch space and may leave temporary artefacts if a process or device crashes.
- AnyToAny does not silently archive or back up user files. A downloaded or exported file is saved only after the user requests it.
- No analytics, tracking pixels, accounts or remote conversion API are included in this starter release.

A strict guarantee that no bytes ever touch disk during local conversion is not possible for every third-party desktop codec; this release guarantees no AnyToAny cloud storage and no deliberate persistent application storage of browser input files. Speech-to-text transcription is not included; audio conversion and waveform visualisation do not send audio to a remote transcription service.


Image codec WebAssembly and PDF worker code may be cached as application assets. The service worker does not cache selected source files, thumbnails, blobs, or converted output files. Browser conversions remain in the active page/worker session until the user downloads or clears them.
