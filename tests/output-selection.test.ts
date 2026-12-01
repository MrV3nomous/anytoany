import { describe, expect, it } from "vitest";
import {
  reconcileGroupOutputSelection,
  reconcileOutputSelection,
  resolveOutputTargets,
} from "../src/web/output-selection.js";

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

describe("incremental output selection", () => {
  const existingResults = [
    { targetId: "jpg", fileName: "photo.jpg" },
    { targetId: "png", fileName: "photo.png" },
    { targetId: "webp", fileName: "photo.webp" },
  ];

  it("keeps completed outputs when one selected format is removed", () => {
    const change = reconcileOutputSelection(
      ["jpg", "png", "webp"],
      ["jpg", "webp"],
      existingResults,
    );

    expect(change.retainedResults.map((result) => result.targetId)).toEqual(["jpg", "webp"]);
    expect(change.removedResults.map((result) => result.targetId)).toEqual(["png"]);
    expect(change.addedTargetIds).toEqual([]);
    expect(change.targetsToConvert).toEqual([]);
  });

  it("only schedules formats newly added to a file", () => {
    const change = reconcileOutputSelection(
      ["jpg", "png"],
      ["jpg", "png", "webp"],
      existingResults.slice(0, 2),
    );

    expect(change.retainedResults.map((result) => result.targetId)).toEqual(["jpg", "png"]);
    expect(change.removedResults).toEqual([]);
    expect(change.addedTargetIds).toEqual(["webp"]);
    expect(change.targetsToConvert).toEqual(["webp"]);
  });

  it("retries selected formats whose output is missing without rerunning completed formats", () => {
    const change = reconcileOutputSelection(
      ["jpg", "png"],
      ["jpg", "png", "webp"],
      [existingResults[0]],
    );

    expect(change.retainedResults.map((result) => result.targetId)).toEqual(["jpg"]);
    expect(change.targetsToConvert).toEqual(["png", "webp"]);
  });

  it("converts only the output removed earlier when resetting to group formats", () => {
    const afterRemovingPng = reconcileOutputSelection(
      ["jpg", "png", "webp"],
      ["jpg", "webp"],
      existingResults,
    );
    const change = reconcileOutputSelection(
      ["jpg", "webp"],
      ["jpg", "png"],
      afterRemovingPng.retainedResults,
    );

    expect(change.retainedResults.map((result) => result.targetId)).toEqual(["jpg"]);
    expect(change.removedResults.map((result) => result.targetId)).toEqual(["webp"]);
    expect(change.addedTargetIds).toEqual(["png"]);
    expect(change.targetsToConvert).toEqual(["png"]);
  });

  it("updates group outputs without rerunning completed outputs or overriding file-specific choices", () => {
    const changes = reconcileGroupOutputSelection(
      ["jpg", "png", "webp"],
      ["jpg", "webp"],
      [
        { id: "inherited", results: existingResults },
        { id: "custom", targetOverride: ["png"], results: [existingResults[1]] },
      ],
    );

    expect(changes).toHaveLength(2);
    expect(changes[0]?.retainedResults.map((result) => result.targetId)).toEqual(["jpg", "webp"]);
    expect(changes[0]?.removedResults.map((result) => result.targetId)).toEqual(["png"]);
    expect(changes[0]?.targetsToConvert).toEqual([]);
    expect(changes[1]?.retainedResults.map((result) => result.targetId)).toEqual(["png"]);
    expect(changes[1]?.removedResults).toEqual([]);
    expect(changes[1]?.targetsToConvert).toEqual([]);
  });
});
