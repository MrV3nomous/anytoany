import { describe, expect, it } from "vitest";
import { getPresentationSlideOrder } from "../src/core/presentation.js";

describe("PowerPoint slide ordering", () => {
  it("uses the order declared by presentation relationships", () => {
    const presentation =
      `<p:presentation><p:sldIdLst>` +
      `<p:sldId id="256" r:id="rId2"/><p:sldId id="257" r:id="rId1"/>` +
      `</p:sldIdLst></p:presentation>`;
    const relationships =
      `<Relationships>` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide2.xml"/>` +
      `</Relationships>`;
    expect(
      getPresentationSlideOrder(presentation, relationships, [
        "ppt/slides/slide1.xml",
        "ppt/slides/slide2.xml",
      ]),
    ).toEqual(["ppt/slides/slide2.xml", "ppt/slides/slide1.xml"]);
  });

  it("ignores external and missing slide relationships", () => {
    const presentation =
      `<p:presentation><p:sldIdLst>` +
      `<p:sldId id="256" r:id="rId1"/><p:sldId id="257" r:id="rId2"/>` +
      `</p:sldIdLst></p:presentation>`;
    const relationships =
      `<Relationships>` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="https://example.com/slide.xml" TargetMode="External"/>` +
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/missing.xml"/>` +
      `</Relationships>`;
    expect(
      getPresentationSlideOrder(presentation, relationships, [
        "ppt/slides/slide10.xml",
        "ppt/slides/slide2.xml",
      ]),
    ).toEqual(["ppt/slides/slide2.xml", "ppt/slides/slide10.xml"]);
  });

  it("uses natural slide numbering when presentation metadata is unavailable", () => {
    expect(
      getPresentationSlideOrder("", "", [
        "ppt/slides/slide10.xml",
        "ppt/slides/slide2.xml",
        "ppt/slides/slide1.xml",
      ]),
    ).toEqual(["ppt/slides/slide1.xml", "ppt/slides/slide2.xml", "ppt/slides/slide10.xml"]);
  });
});
