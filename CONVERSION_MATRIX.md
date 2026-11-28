# AnyToAny 0.9.4 — conversion matrix

This file is the release source of truth for source formats, valid target formats, engine requirements and limitations. An output is available only where a real conversion, extraction, rendering, repackaging or inspection operation exists. The presence of an extension in the shared catalogue does not imply that every browser or native engine can decode it.

## At a glance

| Source family | Browser/PWA outputs | CLI outputs | Text and inspection |
|---|---|---|---|
| Image | Image formats reported writable by the browser ImageMagick WASM build; PNG/JPEG/WebP/AVIF/GIF/TIFF/BMP/PPM canvas fallback where supported; PDF | ImageMagick/Sharp formats reported or supported by the installed engine; PDF | English OCR TXT; diagnostic TXT |
| Video | MP4, WebM, MKV, MOV, AVI, MPEG, animated GIF; frame ZIP; extract audio; extract embedded SRT/VTT subtitles | MP4, M4V, MOV, MKV, WebM, AVI, MPG/MPEG, FLV, TS, 3GP, WMV, OGV, GIF; JPG/PNG frames; extract audio and embedded subtitles | Diagnostic TXT in browser; FFprobe stream/format JSON in CLI |
| Audio | MP3, WAV, FLAC, M4A/AAC, OGG, Opus, AIFF, CAF, AC-3, MP2; waveform PNG | MP3, WAV, FLAC, M4A/AAC, OGG, Opus, AIFF, AC-3/E-AC-3, MP2, WMA, MKA, AU, CAF; waveform PNG/JPG | Diagnostic TXT in browser; FFprobe stream/format JSON in CLI |
| PDF | PDF re-save; TXT; Markdown; readable HTML; OCR TXT; page images (PNG/JPEG ZIP and runtime ImageMagick image writers) | PDF create/merge/split/re-save; TXT; Markdown/HTML via Poppler; PNG/JPEG page render | Selectable text; scanned-page OCR with Tesseract |
| DOCX | TXT, Markdown, HTML, text-based PDF | TXT, Markdown, HTML, text-based PDF via Mammoth; broader Office conversions through LibreOffice | Mammoth or LibreOffice TXT extraction |
| ODT / OTT | `.odt`/`.ott` → TXT, Markdown, HTML, text-based PDF from `content.xml` | Same content XML text exports; LibreOffice for broader Office conversions | OpenDocument paragraph, heading and table-cell text |
| Other office documents | Inspection TXT unless a browser-specific route is listed | LibreOffice-supported source and output combinations | LibreOffice TXT export where supported |
| Spreadsheet / table | XLS/XLSX/XLSM/ODS/CSV/TSV/JSON/JSONL/NDJSON input to XLSX/XLS/ODS/CSV/TSV/JSON/HTML/Markdown/TXT/text-based PDF | CSV/TSV/XLS/XLSX/XLSM/ODS/JSON/JSONL/NDJSON input to XLSX/XLS/ODS/CSV/TSV/JSON/HTML/Markdown/TXT; LibreOffice adds Office/PDF routes | Worksheet rows and cells to TXT; JSON tables to TXT |
| Presentation | PPTX slide outline to TXT/Markdown/HTML/text-based PDF | PPTX/PPTM/PPSX slide outline to Markdown/HTML/text-based PDF; LibreOffice-supported presentation conversions | Slide text from supported OOXML presentations; LibreOffice TXT export for supported legacy presentations |
| Text / markup | TXT, MD, HTML, XML and TeX-like text to TXT/MD/HTML/PDF where the browser text parser supports the source | Raw text/markup conversion; LibreOffice/Pandoc when installed | Text content extraction; diagnostic TXT if binary/unknown |
| Archive | ZIP/TAR/TAR.GZ repack; archive entry list TXT | 7-Zip supported archive repack/extract/list; ISO creation through xorriso workflows | Entry path/size list (browser simple archive formats); full 7-Zip listing in CLI |
| Disc image | Inspection TXT | ISO/UDF/virtual-image listing and extraction where 7-Zip can read it; ISO creation from folders with xorriso | Diagnostic TXT or tool listing |
| E-book | `.epub` → TXT, Markdown, HTML, text-based PDF; other containers diagnostic TXT | Calibre-supported conversions among EPUB/MOBI/AZW3/FB2/LIT/LRF/PDB/PDF/TXT/RTF/DOCX/HTMLZ | EPUB spine text in browser; Calibre TXT export for supported non-DRM books in CLI |
| Subtitle | SRT/VTT/ASS/SSA/SBV/TTML/DFXP → SRT/VTT/ASS/TXT when cue timing is parseable; binary/paired formats inspected | SRT/VTT/ASS/SSA conversion through FFmpeg; extract embedded subtitle streams from video to supported subtitle formats | Subtitle cue/dialogue text |
| Data / database | JSON-family and delimited tables through the spreadsheet targets above; other formats inspection TXT | JSON/JSONL/NDJSON/CSV/TSV through SheetJS; other structured databases inspection TXT | Raw text when readable; diagnostic TXT otherwise |
| Font | Inspection TXT | Inspection TXT | Binary header and printable strings only; no font outline conversion in this release |
| 3D | Inspection TXT | Inspection TXT | Text-like OBJ/MTL/GLTF/GCODE where available; binary format diagnostic otherwise |
| CAD / engineering | Inspection TXT | Inspection TXT | Text-like DXF/STEP/IGES/GCODE where available; binary format diagnostic otherwise |
| Unknown extension | Inspection TXT | Inspection TXT | Header bytes, printable strings and UTF-8 preview when text-like |

## Supported source extensions and target families

### Images

The shared catalogue recognises:

- Common raster: `.jpg`, `.jpeg`, `.jpe`, `.jfif`, `.jif`, `.pjpeg`, `.pjp`, `.png`, `.apng`, `.webp`, `.avif`, `.gif`, `.tif`, `.tiff`, `.bmp`, `.dib`, `.svg`.
- High-efficiency and professional: `.heic`, `.heif`, `.hif`, `.heifs`, `.jxl`, `.jp2`, `.j2k`, `.j2c`, `.jpc`, `.jpf`, `.jpx`, `.jpm`, `.hdr`, `.pic`, `.exr`, `.fit`, `.fits`, `.fts`.
- Portable bitmap: `.pbm`, `.pgm`, `.ppm`, `.pnm`, `.pfm`, `.pam`.
- Camera RAW catalogue: `.3fr`, `.ari`, `.arw`, `.bay`, `.cap`, `.cr2`, `.cr3`, `.crw`, `.dcr`, `.dcs`, `.dng`, `.drf`, `.eip`, `.erf`, `.fff`, `.gpr`, `.iiq`, `.k25`, `.kdc`, `.mdc`, `.mef`, `.mos`, `.mrw`, `.nef`, `.nrw`, `.obm`, `.orf`, `.pef`, `.ptx`, `.pxn`, `.raf`, `.rwl`, `.rw2`, `.sr2`, `.srf`, `.srw`, `.x3f`.
- Specialist raster catalogue: `.tga`, `.pcx`, `.dds`, `.qoi`, `.ico`, `.icns`, `.psd`, `.psb`, `.xcf`, `.ras`, `.xbm`, `.xpm`, `.wbmp`, `.sgi`, `.aai`, `.avs`, `.bie`, `.cal`, `.cals`, `.cin`, `.dcx`, `.dpx`, `.dxt1`, `.dxt5`, `.fax`, `.ff`, `.fl32`, `.g3`, `.g4`, `.hrz`, `.jbg`, `.jbig`, `.jng`, `.jnx`, `.jps`, `.mac`, `.mat`, `.miff`, `.mng`, `.mtv`, `.mvg`, `.otb`, `.palm`, `.pcd`, `.pcds`, `.pct`, `.pgx`, `.phm`, `.picon`, `.pwp`, `.rgf`, `.rla`, `.rle`, `.sct`, `.sf3`, `.sfw`, `.sixel`, `.tim`, `.viff`, `.wmf`, `.wmz`, `.wpg`, `.xwd`, `.yuv`, `.rgb`, `.rgba`, `.bmp2`, `.bmp3`, `.png8`, `.png24`, `.png32`, `.png48`, `.png64`.
- Medical and whole-slide catalogue: `.dcm`, `.dicom`, `.svs`, `.mrxs`, `.ndpi`, `.scn`, `.vms`, `.vmu`, `.bif`.

**Targets:** compatible image encoders (runtime-detected for ImageMagick) and PDF. Image-to-text is English OCR, not image metadata extraction. The browser may flatten animation or multi-page inputs to the first frame/page on some routes. Medical/whole-slide conversion must not be used as a substitute for validated diagnostic imaging workflows.

### Video

Catalogue inputs: `.mp4`, `.m4v`, `.mov`, `.qt`, `.mkv`, `.mk3d`, `.webm`, `.avi`, `.wmv`, `.asf`, `.flv`, `.f4v`, `.mpg`, `.mpeg`, `.m1v`, `.m2v`, `.vob`, `.ts`, `.mts`, `.m2ts`, `.3gp`, `.3g2`, `.amv`, `.bik`, `.cavs`, `.fli`, `.flc`, `.gxf`, `.ivf`, `.mjpeg`, `.ogv`, `.dv`, `.mxf`, `.mj2`, `.rm`, `.rmvb`, `.roq`, `.swf`, `.nut`, `.y4m`.

**Targets:** `.mp4`, `.m4v`, `.mov`, `.mkv`, `.webm`, `.avi`, `.mpg`, `.mpeg`, `.flv`, `.ts`, `.3gp`, `.wmv`, `.ogv`, `.gif`; extract audio to supported audio targets; extract still frames as JPG/PNG (CLI) or ZIP of JPG frames (browser). Video-to-subtitle export is available in browser and CLI for embedded subtitle streams and compatible codecs; browser targets are SRT/VTT, while the CLI may offer additional subtitle formats. Speech transcription from soundtrack is not included.

### Audio

Catalogue inputs: `.mp3`, `.wav`, `.wave`, `.flac`, `.aac`, `.m4a`, `.m4b`, `.ogg`, `.oga`, `.opus`, `.aiff`, `.aif`, `.caf`, `.au`, `.snd`, `.wma`, `.ape`, `.wv`, `.tta`, `.tak`, `.mpc`, `.mp2`, `.alac`, `.ac3`, `.eac3`, `.dts`, `.amr`, `.mid`, `.midi`, `.kar`, `.ra`, `.ram`, `.voc`, `.mka`, `.m4p`, `.3ga`.

**Targets:** `.mp3`, `.wav`, `.flac`, `.m4a`, `.aac`, `.ogg`, `.opus`, `.aiff`, `.ac3`, `.eac3`, `.mp2`, `.wma`, `.mka`, `.au`, `.caf` in CLI; browser targets are `.mp3`, `.wav`, `.flac`, `.m4a`, `.ogg`, `.opus`, `.aiff`, `.caf`, `.ac3`, `.mp2`. Audio-to-image waveform: PNG in browser, PNG/JPG in CLI. Speech-to-text is not part of this release.

### PDF

`.pdf` to PDF re-save, selectable TXT, extracted HTML, scanned-page OCR TXT, and rendered page images. Browser page images are bundled as ZIP; browser limits are 75 MB per source, 50 pages for OCR and 150 pages for page rendering. CLI uses Poppler for selectable text and page rasterisation; OCR requires native Tesseract and `--ocr`.

### Documents and presentations

- Browser WordprocessingML sources: `.docx`, `.docm` and `.dotx` → `.txt`, `.md`, `.html`, text-based `.pdf` using Mammoth. Macro code, template behaviours, embedded objects and exact Word pagination are not reproduced. CLI uses Mammoth for DOCX text/Markdown/HTML/text-PDF. Browser ODT/OTT source: `.odt`/`.ott` → `.txt`, `.md`, `.html`, text-based `.pdf` by extracting OpenDocument `content.xml`; CLI also reads that XML for text-oriented exports and uses LibreOffice for broader Office conversion. Markdown/HTML/PDF preserve extracted structure/text, not Word's exact pagination or all embedded objects.
- Browser OOXML presentation sources: `.pptx`, `.pptm` and `.ppsx` → `.txt`, `.md`, `.html`, text-based `.pdf` slide outlines. These are text exports, not rendered slides; visual layouts, transitions and charts are not reproduced. CLI supports PPTX/PPTM/PPSX slide outlines to Markdown/HTML/text-PDF and can use LibreOffice for supported format conversions.
- CLI LibreOffice input family: `.doc`, `.docx`, `.docm`, `.dot`, `.dotx`, `.odt`, `.ott`, `.rtf`, `.wps`, `.wpd`, `.pages`, `.txt`, `.md`, `.markdown`, `.rst`, `.org`, `.html`, `.htm`, `.xhtml`, `.xml`, `.tex`, `.latex`, `.ps`, `.eps`, `.xps`, `.oxps`, `.xls`, `.xlsx`, `.xlsm`, `.xlt`, `.ods`, `.ots`, `.csv`, `.tsv`, `.ppt`, `.pptx`, `.pptm`, `.pps`, `.ppsx`, `.odp`, `.otp`, `.key`. Outputs depend on the installed LibreOffice filter support and include `.pdf`, `.docx`, `.odt`, `.rtf`, `.txt`, `.html`, `.htm`, `.xhtml`, `.doc`, `.pptx`, `.ppt`, `.odp`, `.xlsx`, `.xls`, `.ods`, `.csv`, `.tsv`.

### Spreadsheets and data

Browser SheetJS inputs: `.csv`, `.tsv`, `.xlsx`, `.xls`, `.xlsm`, `.ods`, `.json`, `.jsonl`, `.ndjson`. Browser outputs: `.xlsx`, `.xls`, `.ods`, `.csv`, `.tsv`, `.json`, `.html`, `.md`, `.txt`, text-based `.pdf` reports.

CLI SheetJS inputs: `.csv`, `.tsv`, `.xlsx`, `.xls`, `.xlsm`, `.ods`, `.json`, `.jsonl`, `.ndjson`. CLI outputs: `.xlsx`, `.xls`, `.ods`, `.csv`, `.tsv`, `.json`, `.html`, `.md`, `.txt`. Multi-sheet workbook outputs preserve sheet names; CSV/TSV output is the first sheet. Macro-enabled workbook content, formulas, charts, pivot tables and advanced proprietary features may not survive all output formats. `.parquet`, `.orc`, `.avro`, `.feather`, `.sqlite`, `.db`, `.db3`, YAML, TOML and SQL are catalogued but do not yet have schema-aware cross-format conversion adapters; they can be exported as raw/diagnostic text where appropriate.

### Archives and disk images

- Browser simple archives: `.zip`, `.tar`, `.tar.gz`, `.tgz` → archive listing `.txt`, `.zip`, `.tar`, `.tar.gz`.
- CLI 7-Zip catalogue: `.zip`, `.zipx`, `.jar`, `.xpi`, `.7z`, `.rar`, `.r00`, `.r01`, `.tar`, `.tar.gz`, `.tgz`, `.tar.bz2`, `.tbz2`, `.tbz`, `.tar.xz`, `.txz`, `.tar.zst`, `.tzst`, `.gz`, `.bz2`, `.xz`, `.zst`, `.lz`, `.lzma`, `.lz4`, `.br`, `.Z`, `.cab`, `.arj`, `.lzh`, `.lha`, `.cpio`, `.wim`, `.esd`, `.deb`, `.rpm`, `.pkg`, `.xar`. Supported outputs are `.zip`, `.7z`, `.tar`, `.tar.gz`, `.tar.bz2`, `.tar.xz` and supported aliases; RAR is read-only.
- Disc-image catalogue: `.iso`, `.udf`, `.vhd`, `.vhdx`, `.vdi`, `.vmdk`, `.qcow`, `.qcow2`, `.img`, `.dmg`. CLI extraction depends on 7-Zip reading the image. ISO creation from folders requires xorriso.

### E-books

Browser EPUB output uses the package reading order and extracted XHTML content. It does not preserve embedded images, complex CSS, page geometry or fixed-layout styling. DRM/encrypted books are unsupported.

Catalogue inputs: `.epub`, `.mobi`, `.azw`, `.azw3`, `.fb2`, `.djvu`, `.lit`, `.lrf`, `.pdb`, `.cbz`, `.cbr`, `.cb7`, `.cbt`. Browser reads EPUB OPF manifests and XHTML spine items in reading order, exporting `.txt`, `.md`, `.html` or text-based `.pdf`; book images, CSS fidelity and fixed-layout pagination are not retained. Other browser e-book containers are inspection-only. CLI Calibre supports the formats its local installation can read/write; targets include `.epub`, `.mobi`, `.azw3`, `.fb2`, `.lit`, `.lrf`, `.pdb`, `.pdf`, `.txt`, `.rtf`, `.docx`, `.htmlz`. DRM-protected content is not supported.

### Subtitles

Catalogue inputs: `.srt`, `.ass`, `.ssa`, `.vtt`, `.sub`, `.idx`, `.scc`, `.ttml`, `.dfxp`, `.sbv`. Browser converts SRT/VTT/ASS/SSA/SBV/TTML/DFXP cues to SRT, VTT, ASS or TXT when the input has parseable timing. Complex ASS styling is simplified in SRT/VTT; generated ASS uses a basic default style. Binary or paired formats such as VobSub `.sub`/`.idx` and specialist SCC remain inspection-only in the browser. CLI FFmpeg converts `.srt`, `.vtt`, `.ass`, `.ssa` and can extract embedded video subtitle streams where the installed codecs support them.

### Font, 3D and CAD

Catalogue extensions: fonts `.ttf`, `.otf`, `.woff`, `.woff2`, `.eot`; 3D `.obj`, `.stl`, `.fbx`, `.gltf`, `.glb`, `.dae`, `.3ds`, `.ply`, `.abc`, `.usd`, `.usdz`, `.blend`; CAD `.step`, `.stp`, `.iges`, `.igs`, `.dwg`, `.dxf`, `.3mf`, `.gcode`. This release provides diagnostic TXT inspection only for these families. Semantic format conversion is planned and is not advertised as implemented.

## Common CLI usage

```powershell
npm run convert -- .\photo.heic --output .\converted\photo.png
npm run convert -- .\voice.wav --output .\converted\voice.flac
npm run convert -- .\recording.mp4 --output .\converted\recording.mp3
npm run convert -- .\captions.srt --output .\converted\captions.vtt
npm run text -- .\report.docx --output .\report.txt
npm run text -- .\scan.pdf --output .\scan.txt --ocr
npm run text -- .\unknown.bin --output .\inspection.txt
```

`npm run cli:engines` reports which optional local engines are detected. All CLI output paths must be explicit. Existing outputs are not overwritten unless `--overwrite` is supplied to `convert` or the relevant specialised command.

## Universal text output

The browser and CLI provide a TXT destination for every accepted file, including unknown extensions. When a format-aware reader is available, TXT contains extracted document text, table cells, slide text, PDF text/OCR, image OCR, subtitle dialogue, archive entry listings, e-book text or media metadata. Otherwise TXT is a diagnostic inspection report with the file name, MIME/extension, size, sampled header bytes, printable strings and (when sufficiently text-like) a UTF-8 preview. This fallback does not decrypt, decompress, render or semantically decode an unsupported binary format.

## Important limitations

- There is no universal binary-to-text decoder. Unknown files produce a diagnostic TXT report of bytes and printable strings; they do not become meaningful prose.
- Audio transcoding and waveform generation are implemented, but speech-to-text transcription is not.
- Browser FFmpeg WebAssembly is limited to 120 MB per media file; browser worker conversion has a 75 MB general file limit, with device-aware image pixel limits. Some native-only codecs and delegates remain unavailable in WASM.
- Browser OCR currently defaults to English and fetches model assets on first use. The source stays on-device.
- Container/codec, archive, Office, e-book and specialist image support is conditional on the installed engine's real reader/writer support. A listed extension is not a guarantee that an arbitrary file with that extension is valid or decodable.
