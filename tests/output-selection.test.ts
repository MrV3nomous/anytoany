import { describe, expect, it } from "vitest";
import { resolveOutputTargets } from "../src/web/output-selection.js";

describe("file output inheritance", () => {
  it("uses the group outputs when a file has no override", () => {
    expect(resolveOutputTargets(["jpg", "png"])).toEqual(["jpg", "png"]);
  });

  it("uses only the file override when one is present", () => {
    expect(resolveOutputTargets(["jpg", "png"], ["webp"])).toEqual(["webp"]);
  });

  it("allows an empty file override to opt out of group outputs", () => {
    expect(resolveOutputTargets(["jpg", "png"], [])).toEqual([]);
  });
});
