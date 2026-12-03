import { readNightMode } from "./read-night-mode.mjs";
import { normalizeQueueDir } from "./internal/normalize-queue-dir.mjs";

/**
 * G1/S4: the checkpoint the runner awaits before each claim. It reads
 * `nightmode.json` every time, so an OFF written by any process stops this runner.
 */
export function createNightModeCheckpoint(queueDir) {
  const dir = normalizeQueueDir(queueDir);
  return async () => (await readNightMode({ queueDir: dir })).mode === "on";
}
