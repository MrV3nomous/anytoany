import { describe, expect, it } from "vitest";
import {
  registerBrowserConversionEngineCleanup,
  runBrowserConversionTask,
} from "../src/web/conversion-queue.js";

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

describe("browser conversion scheduler", () => {
  it("runs heavy conversion tasks one at a time", async () => {
    const events: string[] = [];
    const first = runBrowserConversionTask(async () => {
      events.push("first:start");
      await pause(10);
      events.push("first:end");
    });
    const second = runBrowserConversionTask(async () => {
      events.push("second:start");
      await pause(1);
      events.push("second:end");
    });
    await Promise.all([first, second]);
    expect(events).toEqual(["first:start", "first:end", "second:start", "second:end"]);
  });

  it("continues scheduling after a task fails", async () => {
    const events: string[] = [];
    const first = runBrowserConversionTask(async () => {
      events.push("first");
      throw new Error("expected failure");
    });
    const second = runBrowserConversionTask(async () => {
      events.push("second");
      return "ready";
    });
    await expect(first).rejects.toThrow("expected failure");
    await expect(second).resolves.toBe("ready");
    expect(events).toEqual(["first", "second"]);
  });
  it("handles a 10,000-task batch without overlapping conversion work", async () => {
    let active = 0;
    let maximumActive = 0;
    const tasks = Array.from({ length: 10_000 }, (_, index) =>
      runBrowserConversionTask(async () => {
        active += 1;
        maximumActive = Math.max(maximumActive, active);
        active -= 1;
        return index;
      }),
    );
    const results = await Promise.all(tasks);
    expect(results).toHaveLength(10_000);
    expect(results[0]).toBe(0);
    expect(results.at(-1)).toBe(9_999);
    expect(maximumActive).toBe(1);
  });

  it("releases the previous engine before switching conversion engines", async () => {
    const events: string[] = [];
    const releaseUniversal = registerBrowserConversionEngineCleanup("universal", () => {
      events.push("release:universal");
    });
    const releaseMedia = registerBrowserConversionEngineCleanup("media", () => {
      events.push("release:media");
    });
    try {
      await runBrowserConversionTask(async () => {
        events.push("universal:run");
      }, "universal");
      await runBrowserConversionTask(async () => {
        events.push("media:run");
      }, "media");
      await runBrowserConversionTask(async () => {
        events.push("media:run-again");
      }, "media");
      await runBrowserConversionTask(async () => {
        events.push("universal:run-again");
      }, "universal");
      expect(events).toEqual([
        "universal:run",
        "release:universal",
        "media:run",
        "media:run-again",
        "release:media",
        "universal:run-again",
      ]);
    } finally {
      releaseUniversal();
      releaseMedia();
    }
  });
});
