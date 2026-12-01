import { describe, expect, it } from "vitest";
import {
  isBrowserBatchFileAllowed,
  MAX_BROWSER_BATCH_FILE_BYTES,
  MAX_BROWSER_BATCH_FILES,
  MAX_BROWSER_BATCH_OUTPUTS,
  MAX_BROWSER_BATCH_SOURCE_BYTES,
} from "../src/web/batch-policy.js";

describe("browser batch admission", () => {
  it("accepts a full batch of 10,000 small files", () => {
    let accepted = 0;
    let bytes = 0;
    for (let index = 0; index < MAX_BROWSER_BATCH_FILES; index += 1) {
      const fileBytes = 1024;
      if (isBrowserBatchFileAllowed(0, 0, accepted, bytes, fileBytes)) {
        accepted += 1;
        bytes += fileBytes;
      }
    }
    expect(accepted).toBe(10_000);
    expect(bytes).toBe(10_000 * 1024);
    expect(isBrowserBatchFileAllowed(0, 0, accepted, bytes, 1)).toBe(false);
  });

  it("enforces per-file and aggregate byte limits without integer overflow", () => {
    expect(isBrowserBatchFileAllowed(0, 0, 0, 0, MAX_BROWSER_BATCH_FILE_BYTES)).toBe(true);
    expect(isBrowserBatchFileAllowed(0, 0, 0, 0, MAX_BROWSER_BATCH_FILE_BYTES + 1)).toBe(false);
    expect(isBrowserBatchFileAllowed(0, MAX_BROWSER_BATCH_SOURCE_BYTES - 1, 0, 0, 2)).toBe(false);
    expect(isBrowserBatchFileAllowed(0, Number.MAX_SAFE_INTEGER, 0, 0, 1)).toBe(false);
    expect(isBrowserBatchFileAllowed(-1, 0, 0, 0, 1)).toBe(false);
  });

  it("keeps the total output task cap explicit", () => {
    expect(MAX_BROWSER_BATCH_OUTPUTS).toBe(50_000);
    expect(MAX_BROWSER_BATCH_FILES).toBe(10_000);
  });
});
