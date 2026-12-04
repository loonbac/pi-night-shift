import { readNightMode } from "./read-night-mode.mjs";
import { normalizeQueueDir } from "./internal/normalize-queue-dir.mjs";

/**
 * G1/S4: a boolean probe over `nightmode.json` for a caller that loops over
 * claims. It reads the file every time, so an OFF written by any process stops
 * the next claim in this one.
 */
export function createNightModeCheckpoint(queueDir) {
  const dir = normalizeQueueDir(queueDir);
  return async () => (await readNightMode({ queueDir: dir })).mode === "on";
}
