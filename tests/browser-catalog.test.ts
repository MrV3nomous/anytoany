import { describe, expect, it } from "vitest";
import {
  type BrowserImageFormatCapability,
  browserBatchKeyForFamily,
  browserBatchLabelForKey,
  classifyBrowserFile,
  fileGroupKey,
  getBrowserTargets,
  groupBrowserTargets,
} from "../src/web/browser-catalog.js";

function makeFile(name: string, type = ""): File {
  return new File(["local test data"], name, { type, lastModified: 1 });
}

describe("browser file classification", () => {
  it("recognises known families and keeps unknown files inspectable", () => {
    expect(classifyBrowserFile(makeFile("photo.heic")).family).toBe("image");
    expect(classifyBrowserFile(makeFile("clip.mp4", "video/mp4")).family).toBe("video");
    expect(classifyBrowserFile(makeFile("track.flac", "audio/flac")).family).toBe("audio");
    expect(classifyBrowserFile(makeFile("report.pdf", "application/pdf")).family).toBe("pdf");
    expect(classifyBrowserFile(makeFile("table.csv")).family).toBe("spreadsheet");
    expect(classifyBrowserFile(makeFile("bundle.zip")).family).toBe("archive");
    expect(classifyBrowserFile(makeFile("report.docx")).family).toBe("document");
    expect(classifyBrowserFile(makeFile("slides.pptx")).family).toBe("presentation");
    expect(classifyBrowserFile(makeFile("records.bin", "text/csv")).family).toBe("spreadsheet");
    expect(classifyBrowserFile(makeFile("data.bin", "application/json")).family).toBe("data");
    expect(classifyBrowserFile(makeFile("mystery.custom")).support).toBe("browser");
    expect(
      getBrowserTargets("unknown", "browser", [makeFile("mystery.custom")], []).map(
        (target) => target.id,
      ),
    ).toContain("inspect-txt");
  });

  it("groups unlisted formats by detected family to keep high-volume queues compact", () => {
    const unknown = classifyBrowserFile(makeFile("mystery.one-off"));
    const otherUnknown = classifyBrowserFile(makeFile("different.extension"));
    const image = classifyBrowserFile(makeFile("camera.unknown", "image/x-camera-format"));
    const otherImage = classifyBrowserFile(makeFile("other.custom", "image/x-camera-format"));
    expect(unknown.formatKey).toBe("unknown");
    expect(otherUnknown.formatKey).toBe("unknown");
    expect(image.formatKey).toBe("image-unlisted");
    expect(otherImage.formatKey).toBe("image-unlisted");
  });

  it("offers text-family targets based on the source MIME type", () => {
    expect(
      getBrowserTargets("document", "browser", [makeFile("notes.bin", "text/plain")], []).map(
        (target) => target.id,
      ),
    ).toEqual(["txt", "md", "html", "pdf"]);
  });

  it("creates a separate group for each input format", () => {
    expect(fileGroupKey("image", "browser", "jpeg")).toBe("image:browser:jpeg");
    expect(fileGroupKey("image", "browser", "png")).toBe("image:browser:png");
    expect(fileGroupKey("image", "browser", "jpeg")).not.toBe(
      fileGroupKey("image", "browser", "png"),
    );
    expect(fileGroupKey("document", "browser", "docx")).not.toBe(
      fileGroupKey("document", "browser", "odt"),
    );
    expect(fileGroupKey("presentation", "browser", "pptx")).not.toBe(
      fileGroupKey("presentation", "browser", "pptm"),
    );
  });

  it("shares batch choices across compatible tabular input families", () => {
    expect(browserBatchKeyForFamily("spreadsheet")).toBe("tabular-data");
    expect(browserBatchKeyForFamily("data")).toBe("tabular-data");
    expect(browserBatchKeyForFamily("image")).toBe("image");
    expect(browserBatchLabelForKey("tabular-data")).toBe("tables and structured data");
  });
});

describe("browser conversion targets", () => {
  it("offers image encoders only when detected and adds OCR and inspection", () => {
    const targets = getBrowserTargets(
      "image",
      "browser",
      [makeFile("photo.png")],
      ["webp", "avif"],
    );
    const ids = targets.map((target) => target.id);
    for (const id of [
      "jpg",
      "png",
      "webp",
      "avif",
      "gif",
      "tiff",
      "bmp",
      "ppm",
      "pdf",
      "image-ocr-txt",
      "inspect-txt",
    ]) {
      expect(ids).toContain(id);
    }
    const withoutWebp = getBrowserTargets(
      "image",
      "browser",
      [makeFile("photo.png")],
      ["avif"],
    ).map((target) => target.id);
    expect(withoutWebp).not.toContain("webp");
  });

  it("offers PDF re-save, selectable text, OCR and page image exports", () => {
    const ids = getBrowserTargets("pdf", "browser", [makeFile("doc.pdf")], []).map(
      (target) => target.id,
    );
    for (const id of ["pdf", "pdf-txt", "pdf-html", "pdf-md", "pdf-ocr-txt", "pdf-png", "pdf-jpg"])
      expect(ids).toContain(id);
  });

  it("uses runtime ImageMagick capabilities for specialist formats", () => {
    const capabilities: BrowserImageFormatCapability[] = [
      {
        format: "TIFF",
        moduleFormat: "TIFF",
        label: "TIFF",
        extension: "tif",
        extensions: [".tif", ".tiff"],
        mimeType: "image/tiff",
        description: "Tagged Image File Format",
        supportsReading: true,
        supportsWriting: true,
        supportsMultipleFrames: true,
      },
      {
        format: "JPEG",
        moduleFormat: "JPEG",
        label: "JPEG",
        extension: "jpg",
        extensions: [".jpg", ".jpeg"],
        mimeType: "image/jpeg",
        description: "JPEG image",
        supportsReading: true,
        supportsWriting: true,
        supportsMultipleFrames: false,
      },
      {
        format: "JXL",
        moduleFormat: "JXL",
        label: "JXL",
        extension: "jxl",
        extensions: [".jxl"],
        mimeType: "image/jxl",
        description: "JPEG XL",
        supportsReading: false,
        supportsWriting: true,
        supportsMultipleFrames: false,
      },
      {
        format: "PNG",
        moduleFormat: "PNG",
        label: "PNG",
        extension: "png",
        extensions: [".png"],
        mimeType: "image/png",
        description: "Portable Network Graphics",
        supportsReading: true,
        supportsWriting: true,
        supportsMultipleFrames: true,
      },
    ];
    const ids = getBrowserTargets(
      "image",
      "browser",
      [makeFile("source.tiff")],
      [],
      capabilities,
    ).map((target) => target.id);
    expect(ids).toContain("magick:jpeg");
    expect(ids).toContain("magick:jxl");
    expect(ids).toContain("magick:png");
    expect(ids).toContain("pdf");
  });

  it("offers runtime-detected PDF page image formats", () => {
    const capabilities: BrowserImageFormatCapability[] = [
      {
        format: "JPEG",
        moduleFormat: "JPEG",
        label: "JPEG",
        extension: "jpg",
        extensions: [".jpg", ".jpeg"],
        mimeType: "image/jpeg",
        description: "JPEG",
        supportsReading: true,
        supportsWriting: true,
        supportsMultipleFrames: false,
      },
      {
        format: "JXL",
        moduleFormat: "JXL",
        label: "JXL",
        extension: "jxl",
        extensions: [".jxl"],
        mimeType: "image/jxl",
        description: "JPEG XL",
        supportsReading: true,
        supportsWriting: true,
        supportsMultipleFrames: false,
      },
    ];
    const ids = getBrowserTargets("pdf", "browser", [makeFile("report.pdf")], [], capabilities).map(
      (target) => target.id,
    );
    expect(ids).toContain("pdf-pages:jxl");
    expect(ids).toContain("pdf-pages:jpeg");
  });

  it("groups output formats into readable categories", () => {
    const targets = getBrowserTargets("image", "browser", [makeFile("photo.png")], ["avif"]);
    const groups = groupBrowserTargets(targets);
    expect(groups.some((group) => group.category === "Common formats")).toBe(true);
    expect(groups.flatMap((group) => group.targets).length).toBe(targets.length);
  });

  it("offers archive repacking and a readable entry list for supported archives", () => {
    const ids = getBrowserTargets("archive", "browser", [makeFile("backup.zip")], []).map(
      (target) => target.id,
    );
    for (const id of ["archive-index", "zip", "tar", "tar-gz"]) expect(ids).toContain(id);
    expect(
      getBrowserTargets("archive", "browser", [makeFile("backup.rar")], []).map(
        (target) => target.id,
      ),
    ).toContain("inspect-txt");
  });

  it("offers workbook and structured-table conversion targets", () => {
    const ids = getBrowserTargets("spreadsheet", "browser", [makeFile("table.csv")], []).map(
      (target) => target.id,
    );
    for (const id of [
      "sheet:xlsx",
      "sheet:xls",
      "sheet:ods",
      "sheet:csv",
      "sheet:tsv",
      "sheet:json",
      "sheet:html",
      "sheet:md",
      "sheet:txt",
      "sheet:pdf",
    ]) {
      expect(ids).toContain(id);
    }
  });

  it("offers DOCX text, Markdown, HTML and text-based PDF outputs", () => {
    const ids = getBrowserTargets("document", "browser", [makeFile("report.docx")], []).map(
      (target) => target.id,
    );
    expect(ids).toEqual(["document-txt", "document-md", "document-html", "document-pdf"]);
  });

  it("offers OpenDocument text, Markdown, HTML and text-based PDF outputs", () => {
    const ids = getBrowserTargets("document", "browser", [makeFile("report.odt")], []).map(
      (target) => target.id,
    );
    expect(ids).toEqual(["document-txt", "document-md", "document-html", "document-pdf"]);
  });

  it("keeps office source formats in separate groups while sharing compatible outputs", () => {
    const docx = classifyBrowserFile(makeFile("report.docx"));
    const odt = classifyBrowserFile(makeFile("report.odt"));
    const pptx = classifyBrowserFile(makeFile("slides.pptx"));
    const pptm = classifyBrowserFile(makeFile("slides.pptm"));
    expect(docx.formatKey).toBe("docx");
    expect(odt.formatKey).toBe("odt");
    expect(pptx.formatKey).toBe("pptx");
    expect(pptm.formatKey).toBe("pptm");
    expect(fileGroupKey(docx.family, docx.support, docx.formatKey)).not.toBe(
      fileGroupKey(odt.family, odt.support, odt.formatKey),
    );
    expect(fileGroupKey(pptx.family, pptx.support, pptx.formatKey)).not.toBe(
      fileGroupKey(pptm.family, pptm.support, pptm.formatKey),
    );
    expect(
      getBrowserTargets("document", "browser", [makeFile("report.docm")], []).map(
        (target) => target.id,
      ),
    ).toEqual(["document-txt", "document-md", "document-html", "document-pdf"]);
    expect(
      getBrowserTargets("presentation", "browser", [makeFile("slides.ppsx")], []).map(
        (target) => target.id,
      ),
    ).toContain("presentation-pdf");
  });

  it("offers SRT and VTT subtitle conversion for common timed-text formats", () => {
    for (const name of [
      "captions.srt",
      "captions.vtt",
      "captions.ass",
      "captions.ssa",
      "captions.sbv",
      "captions.ttml",
      "captions.dfxp",
    ]) {
      const ids = getBrowserTargets("subtitle", "browser", [makeFile(name)], []).map(
        (target) => target.id,
      );
      expect(ids).toContain("srt");
      expect(ids).toContain("vtt");
      expect(ids).toContain("ass");
      expect(ids).toContain("txt");
    }
    const binarySubtitleTargets = getBrowserTargets(
      "subtitle",
      "browser",
      [makeFile("captions.idx")],
      [],
    ).map((target) => target.id);
    expect(binarySubtitleTargets).toEqual(["inspect-txt"]);
  });

  it("offers EPUB text, Markdown, HTML and text-based PDF exports", () => {
    const ids = getBrowserTargets("ebook", "browser", [makeFile("book.epub")], []).map(
      (target) => target.id,
    );
    expect(ids).toEqual(["ebook-txt", "ebook-md", "ebook-html", "ebook-pdf"]);
    expect(
      getBrowserTargets("ebook", "browser", [makeFile("book.mobi")], []).map((target) => target.id),
    ).toEqual(["inspect-txt"]);
  });

  it("offers PowerPoint text, Markdown, HTML and text-based PDF outputs", () => {
    const ids = getBrowserTargets("presentation", "browser", [makeFile("slides.pptx")], []).map(
      (target) => target.id,
    );
    for (const id of [
      "presentation-txt",
      "presentation-md",
      "presentation-html",
      "presentation-pdf",
    ])
      expect(ids).toContain(id);
  });

  it("offers native audio and video conversion targets", () => {
    const audio = getBrowserTargets("audio", "browser", [makeFile("track.mp3")], []).map(
      (target) => target.id,
    );
    const video = getBrowserTargets("video", "browser", [makeFile("clip.mp4")], []).map(
      (target) => target.id,
    );
    expect(audio).toContain("audio-flac");
    expect(audio).toContain("audio-waveform");
    expect(video).toContain("video-mp4");
    expect(video).toContain("extract-audio-mp3");
    expect(video).toContain("extract-subtitle-srt");
    expect(video).toContain("extract-subtitle-vtt");
    expect(video).toContain("video-frames");
  });

  it("does not expose targets when browser support is explicitly disabled", () => {
    expect(getBrowserTargets("document", "desktop", [makeFile("book.docx")], [])).toEqual([]);
  });
});
