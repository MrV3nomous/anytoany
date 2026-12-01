import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { unzipWithinLimits, validateZipArchive } from "../src/core/zip-safety.js";

function addDataDescriptor(archive: Uint8Array, signed: boolean): Uint8Array {
  const original = archive.slice();
  const view = new DataView(original.buffer, original.byteOffset, original.byteLength);
  const eocd = original.length - 22;
  const centralOffset = view.getUint32(eocd + 16, true);
  const nameLength = view.getUint16(26, true);
  const extraLength = view.getUint16(28, true);
  const centralCrc = view.getUint32(centralOffset + 16, true);
  const compressed = view.getUint32(centralOffset + 20, true);
  const uncompressed = view.getUint32(centralOffset + 24, true);
  const dataEnd = 30 + nameLength + extraLength + compressed;
  const descriptor = new Uint8Array(signed ? 16 : 12);
  const descriptorView = new DataView(descriptor.buffer);
  let offset = 0;
  if (signed) {
    descriptorView.setUint32(0, 0x08074b50, true);
    offset = 4;
  }
  descriptorView.setUint32(offset, centralCrc, true);
  descriptorView.setUint32(offset + 4, compressed, true);
  descriptorView.setUint32(offset + 8, uncompressed, true);
  const result = new Uint8Array(original.length + descriptor.length);
  result.set(original.subarray(0, dataEnd), 0);
  result.set(descriptor, dataEnd);
  result.set(original.subarray(dataEnd, centralOffset), dataEnd + descriptor.length);
  result.set(original.subarray(centralOffset), centralOffset + descriptor.length);
  const updated = new DataView(result.buffer);
  updated.setUint16(6, view.getUint16(6, true) | 8, true);
  updated.setUint16(
    centralOffset + descriptor.length + 8,
    view.getUint16(centralOffset + 8, true) | 8,
    true,
  );
  updated.setUint32(result.length - 6, centralOffset + descriptor.length, true);
  updated.setUint32(14, 0, true);
  updated.setUint32(18, 0, true);
  updated.setUint32(22, 0, true);
  return result;
}

describe("ZIP safety validation", () => {
  it("accepts a valid archive and returns its entries", () => {
    const archive = zipSync({
      "word/document.xml": strToU8("<document/>"),
      "word/styles.xml": strToU8("<styles/>"),
    });
    expect(() => validateZipArchive(archive)).not.toThrow();
    expect(Object.keys(unzipWithinLimits(archive))).toEqual([
      "word/document.xml",
      "word/styles.xml",
    ]);
  });

  it("rejects archive paths that escape their package root", () => {
    const archive = zipSync({ "../outside.txt": strToU8("unsafe") });
    expect(() => validateZipArchive(archive)).toThrow("unsafe or invalid entry path");
  });

  it("rejects archives that exceed the configured expanded-size limit", () => {
    const archive = zipSync({ "large.txt": strToU8("x".repeat(4096)) }, { level: 9 });
    expect(() => validateZipArchive(archive, { maxExpandedBytes: 1024 })).toThrow(
      "total extraction limit",
    );
  });

  it("rejects damaged local-file headers before decompression", () => {
    const archive = zipSync({ "file.txt": strToU8("content") });
    const damaged = archive.slice();
    damaged[0] = 0;
    expect(() => validateZipArchive(damaged)).toThrow("invalid local file header");
  });

  it("accepts signed ZIP data descriptors", () => {
    const archive = addDataDescriptor(zipSync({ "file.txt": strToU8("content") }), true);
    expect(() => validateZipArchive(archive)).not.toThrow();
  });

  it("accepts unsigned ZIP data descriptors", () => {
    const archive = addDataDescriptor(zipSync({ "file.txt": strToU8("content") }), false);
    expect(() => validateZipArchive(archive)).not.toThrow();
  });
});
