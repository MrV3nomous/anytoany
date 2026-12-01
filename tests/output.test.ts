import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  commitStagedOutput,
  createOutputStagingDirectory,
  reserveBatchOutputPath,
} from "../src/cli/output.js";

const temporaryDirectories: string[] = [];

async function createFixture(): Promise<{ root: string; destination: string; staged: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "anytoany-output-test-"));
  temporaryDirectories.push(root);
  const stage = await createOutputStagingDirectory(root);
  const destination = path.join(root, "result.bin");
  return { root, destination, staged: path.join(stage, "result.bin") };
}

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("staged output commits", () => {
  it("does not replace an existing output without explicit overwrite", async () => {
    const fixture = await createFixture();
    await writeFile(fixture.destination, "original");
    await writeFile(fixture.staged, "new result");
    await expect(commitStagedOutput(fixture.staged, fixture.destination, false)).rejects.toThrow(
      "Output already exists",
    );
    expect(await readFile(fixture.destination, "utf8")).toBe("original");
  });

  it("preserves an existing output when the staged conversion is empty", async () => {
    const fixture = await createFixture();
    await writeFile(fixture.destination, "original");
    await writeFile(fixture.staged, new Uint8Array());
    await expect(commitStagedOutput(fixture.staged, fixture.destination, true)).rejects.toThrow(
      "non-empty output",
    );
    expect(await readFile(fixture.destination, "utf8")).toBe("original");
  });

  it("replaces an existing output only after a valid staged file exists", async () => {
    const fixture = await createFixture();
    await writeFile(fixture.destination, "original");
    await writeFile(fixture.staged, "new result");
    const bytes = await commitStagedOutput(fixture.staged, fixture.destination, true);
    expect(bytes).toBe(10);
    expect(await readFile(fixture.destination, "utf8")).toBe("new result");
  });

  it("creates a new output without overwriting another file", async () => {
    const fixture = await createFixture();
    await writeFile(fixture.staged, "created");
    const bytes = await commitStagedOutput(fixture.staged, fixture.destination, false);
    expect(bytes).toBe(7);
    expect(await readFile(fixture.destination, "utf8")).toBe("created");
  });
});

describe("batch output naming", () => {
  it("disambiguates repeated source basenames without overwriting the first output", () => {
    const reserved = new Set<string>();
    const first = reserveBatchOutputPath("/outputs", "report.pdf", reserved);
    const second = reserveBatchOutputPath("/outputs", "report.pdf", reserved);
    const third = reserveBatchOutputPath("/outputs", "report.pdf", reserved);
    expect(path.basename(first)).toBe("report.pdf");
    expect(path.basename(second)).toBe("report (2).pdf");
    expect(path.basename(third)).toBe("report (3).pdf");
  });
});
