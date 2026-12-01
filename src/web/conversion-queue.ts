export type BrowserConversionEngine = "universal" | "media" | "zip";

const MAX_QUEUED_CONVERSION_TASKS = 50_000;
let conversionQueue: Promise<void> = Promise.resolve();
let activeEngine: BrowserConversionEngine | null = null;
let queuedTasks = 0;
const cleanupHandlers = new Map<BrowserConversionEngine, () => void | Promise<void>>();

export function registerBrowserConversionEngineCleanup(
  engine: BrowserConversionEngine,
  cleanup: () => void | Promise<void>,
): () => void {
  cleanupHandlers.set(engine, cleanup);
  return () => {
    if (cleanupHandlers.get(engine) === cleanup) cleanupHandlers.delete(engine);
  };
}

export function runBrowserConversionTask<T>(
  operation: () => Promise<T>,
  engine: BrowserConversionEngine = "universal",
): Promise<T> {
  if (queuedTasks >= MAX_QUEUED_CONVERSION_TASKS) {
    return Promise.reject(
      new Error(
        `The browser conversion scheduler reached its ${MAX_QUEUED_CONVERSION_TASKS.toLocaleString()}-task safety limit. Complete or clear the current batch before adding more outputs.`,
      ),
    );
  }
  queuedTasks += 1;
  const run = async (): Promise<T> => {
    if (activeEngine !== engine) {
      const previousEngine = activeEngine;
      if (previousEngine) {
        const cleanup = cleanupHandlers.get(previousEngine);
        if (cleanup) await cleanup();
      }
      activeEngine = engine;
    }
    return operation();
  };
  const task = conversionQueue.then(run, run);
  conversionQueue = task.then(
    () => {
      queuedTasks -= 1;
    },
    () => {
      queuedTasks -= 1;
    },
  );
  return task;
}
