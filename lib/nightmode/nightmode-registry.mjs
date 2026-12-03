import { normalizeQueueDir } from "./internal/normalize-queue-dir.mjs";

/**
 * In-process map of runner handles, one per normalized queueDir (S3). It holds
 * no mode: decisions read `nightmode.json` and the lease file, which are shared
 * across processes. The entry is cleared when the runner promise settles.
 */
const activeRunners = new Map();

export function registerRunnerHandle(queueDir, handle) {
  const record = { handle, lastError: null };
  activeRunners.set(normalizeQueueDir(queueDir), record);
  return record;
}

export function getRunnerRecord(queueDir) {
  return activeRunners.get(normalizeQueueDir(queueDir)) ?? null;
}

export function clearRunnerHandle(queueDir) {
  activeRunners.delete(normalizeQueueDir(queueDir));
}
