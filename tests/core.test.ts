import { describe, expect, it } from "vitest";
import {
  type ConversionOptions,
  INPUT_EXTENSIONS,
  INPUT_FORMAT_CATALOG,
  normalizeOutputFileName,
  OUTPUT_FORMATS,
  validateConversionOptions,
} from "../src/core/types.js";

const defaults: ConversionOptions = {
  format: "jpg",
  quality: 85,
  compression: true,
  metadata: "strip",
};

describe("conversion option validation", () => {
  it("accepts the normal defaults", () => {
    expect(validateConversionOptions(defaults)).toEqual([]);
  });

  it("rejects quality outside 1-100", () => {
    expect(validateConversionOptions({ ...defaults, quality: 101 })).toContain(
      "Quality must be an integer between 1 and 100.",
    );
  });

  it("rejects zero or negative resize dimensions", () => {
    expect(validateConversionOptions({ ...defaults, width: 0 })).toContain(
      "Width must be an integer between 1 and 100,000.",
    );
  });
});

describe("output filenames", () => {
  it("replaces the old extension", () => {
    expect(normalizeOutputFileName("holiday.photo.HEIC", "png")).toBe("holiday.photo.png");
  });

  it("uses jpg as the JPEG extension", () => {
    expect(normalizeOutputFileName("portrait.jpeg", "jpg")).toBe("portrait.jpg");
  });
});

describe("format catalogue", () => {
  it("recognises common raster, vector and HEIF input variants", () => {
    for (const extension of [
      ".jpg",
      ".jfif",
      ".apng",
      ".webp",
      ".avif",
      ".gif",
      ".tif",
      ".bmp",
      ".dib",
      ".svg",
      ".heic",
      ".heif",
      ".hif",
      ".jxl",
      ".jp2",
      ".j2c",
      ".fits",
      ".exr",
      ".dng",
      ".cr3",
      ".pxn",
      ".nef",
      ".raf",
      ".psd",
      ".psb",
      ".qoi",
      ".tga",
      ".dcm",
      ".svs",
      ".aai",
      ".dpx",
      ".miff",
      ".xwd",
    ]) {
      expect(INPUT_EXTENSIONS.has(extension)).toBe(true);
    }
  });

  it("keeps optional codecs explicit in the format catalogue", () => {
    expect(INPUT_FORMAT_CATALOG.some((format) => format.id === "jpeg-xl")).toBe(true);
    expect(INPUT_FORMAT_CATALOG.some((format) => format.id === "jpeg2000")).toBe(true);
    expect(INPUT_FORMAT_CATALOG.some((format) => format.id === "openexr")).toBe(true);
    expect(INPUT_FORMAT_CATALOG.some((format) => format.id === "camera-raw")).toBe(true);
    expect(INPUT_FORMAT_CATALOG.some((format) => format.id === "whole-slide")).toBe(true);
  });

  it("includes GIF as a supported terminal output format", () => {
    expect(OUTPUT_FORMATS).toContain("gif");
    expect(normalizeOutputFileName("sample.png", "gif")).toBe("sample.gif");
  });
});

import {
  CONVERSION_ROUTES,
  detectFormatByExtension,
  getRoutesForInput,
  isRouteCompatible,
  listFormatsByFamily,
  UNIVERSAL_FORMAT_CATALOG,
} from "../src/core/universal-catalog.js";

describe("universal file catalogue", () => {
  it("catalogues all intended major file families", () => {
    const families = new Set(UNIVERSAL_FORMAT_CATALOG.map((format) => format.family));
    for (const family of [
      "image",
      "video",
      "audio",
      "pdf",
      "document",
      "spreadsheet",
      "presentation",
      "archive",
      "disk-image",
      "ebook",
      "subtitle",
      "data",
      "font",
      "3d",
      "cad",
    ]) {
      expect(families.has(family as never)).toBe(true);
    }
  });

  it("uses the longest extension first for compound archive formats", () => {
    expect(detectFormatByExtension("backup.tar.gz")?.id).toBe("archive-tar");
    expect(detectFormatByExtension("book.docx")?.id).toBe("word-documents");
    expect(detectFormatByExtension("disc.iso")?.family).toBe("disk-image");
    expect(detectFormatByExtension("movie.mkv")?.family).toBe("video");
    expect(detectFormatByExtension("movie.mj2")?.family).toBe("video");
    expect(detectFormatByExtension("book.pdb")?.family).toBe("ebook");
    expect(detectFormatByExtension("voice.flac")?.family).toBe("audio");
  });

  it("exposes real conversion routes rather than arbitrary all-to-all conversions", () => {
    expect(isRouteCompatible("image", "image")).toBe(true);
    expect(isRouteCompatible("video", "audio")).toBe(true);
    expect(isRouteCompatible("audio", "audio")).toBe(true);
    expect(isRouteCompatible("archive", "archive")).toBe(true);
    expect(isRouteCompatible("archive", "disk-image")).toBe(true);
    expect(isRouteCompatible("image", "pdf")).toBe(true);
    expect(isRouteCompatible("video", "image")).toBe(true);
    expect(isRouteCompatible("pdf", "audio")).toBe(false);
    expect(isRouteCompatible("font", "video")).toBe(false);
  });

  it("marks routes and future families explicitly", () => {
    const image = UNIVERSAL_FORMAT_CATALOG.find((format) => format.id === "jpeg");
    if (!image) throw new Error("The JPEG format should exist in the universal catalogue.");
    expect(getRoutesForInput(image).some((route) => route.to.includes("image"))).toBe(true);
    expect(
      CONVERSION_ROUTES.some(
        (route) => route.id === "three-d-convert" && route.status === "planned",
      ),
    ).toBe(true);
    expect(listFormatsByFamily("video").some((format) => format.extensions.includes(".mp4"))).toBe(
      true,
    );
  });
});
