# Third-party source and licence inventory

This document records the direct third-party components reviewed for AnyToAny
0.9.4. It is a source locator and version record, not a declaration that all
redistribution obligations have been discharged.

## Browser and media components

| Component                          | Version | Declared licence | Upstream source                                       |
| ---------------------------------- | ------: | ---------------- | ----------------------------------------------------- |
| @ffmpeg/core                       | 0.12.10 | GPL-2.0-or-later | https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v12.10 |
| @ffmpeg/ffmpeg                     | 0.12.15 | MIT              | https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v12.15 |
| @imagemagick/magick-wasm           |  0.0.46 | Apache-2.0       | https://github.com/dlemstra/magick-wasm               |
| heic-to                            |   1.6.7 | LGPL-3.0         | https://github.com/hoppergee/heic-to                  |
| libheif bundled by heic-to         |  1.23.7 | LGPL-3.0         | https://github.com/strukturag/libheif/tree/v1.23.7    |
| SheetJS Community Edition (`xlsx`) |  0.20.3 | Apache-2.0       | https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz   |

## CLI HEIC components

| Component    | Version | Declared licence | Upstream source                                    |
| ------------ | ------: | ---------------- | -------------------------------------------------- |
| heic-convert |   2.1.0 | ISC              | https://github.com/catdad-experiments/heic-convert |
| heic-decode  |   2.1.0 | ISC              | https://github.com/catdad-experiments/heic-decode  |
| libheif-js   |  1.23.5 | LGPL-3.0         | https://github.com/catdad-experiments/libheif-js   |

## Windows desktop Office/PDF import runtime

| Component                                                                                                                                                                                                                                                                                                                                                                                                                                    | Version | Declared licence                          | Upstream source                                                                    |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------: | ----------------------------------------- | ---------------------------------------------------------------------------------- |
| LibreOffice Windows runtime                                                                                                                                                                                                                                                                                                                                                                                                                  |  26.8.3 | MPL-2.0 and additional component licences | https://git.libreoffice.org/core/ ; https://www.libreoffice.org/about-us/licenses/ |
| The Windows desktop package includes the LibreOffice runtime prepared from the official Windows x64 MSI. The package manifest pins the MSI version and checksum. Preserve the MSI/source references, all component notices and the corresponding source materials required by the licences of the redistributed binaries. The exact source archive for LibreOffice 26.8.3.1 is available from the official LibreOffice source download area. |

## FFmpeg source information

The installed @ffmpeg/core package is version 0.12.10 and declares
GPL-2.0-or-later.

The upstream release history identifies v12.10 as the core release and
v12.15 as the JavaScript wrapper release.

The upstream build configuration identifies FFmpeg n5.1.4 and enables GPL
components including x264 and x265. The precise corresponding source and
dependency revisions must be retained when redistributing the compiled
FFmpeg WebAssembly binaries.

References:

- Core package metadata:
  https://github.com/ffmpegwasm/ffmpeg.wasm/blob/v12.10/packages/core/package.json
- Upstream releases:
  https://github.com/ffmpegwasm/ffmpeg.wasm/releases
- FFmpeg source:
  https://github.com/FFmpeg/FFmpeg/tree/n5.1.4
- Core build instructions:
  https://github.com/ffmpegwasm/ffmpeg.wasm/tree/v12.10

The build recipe and all source revisions used to produce the distributed
core must be verified before binary distribution. In particular, do not
assume a floating upstream branch such as master identifies a reproducible
source revision.

## HEIC source information

heic-to 1.6.7 includes a compiled browser implementation incorporating
libheif 1.23.7. Its source repository and the corresponding libheif source
must be retained for redistribution review.

libheif-js 1.23.5 is a separate CLI dependency. Do not confuse it with the
libheif implementation bundled inside heic-to.

The precise build inputs and versions of any additional libraries compiled
into the heic-to WebAssembly distribution still require verification.

## Licence texts in this repository

- ../LICENSE: AnyToAny original source code, MIT.
- GPL-2.0.txt: GNU GPL version 2.
- GPL-3.0.txt: GNU GPL version 3, referenced by LGPL-3.0.
- LGPL-3.0.txt: GNU Lesser General Public License version 3.
- APACHE-2.0.txt: Apache License version 2.0.
- IMAGEMAGICK-NOTICE.txt: Notice distributed with magick-wasm 0.0.46.

The root MIT licence does not replace the licences of third-party components.
Each component retains its own licence and redistribution requirements.

This inventory covers the named packages only. It is not an exhaustive audit
of every direct and transitive dependency in package-lock.json.
