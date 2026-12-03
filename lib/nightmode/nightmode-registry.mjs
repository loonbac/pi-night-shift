/**
 * In-process registry of active night-mode runner handles (S3/S4). Holds at
 * most one runner per queueDir. The single `mode` field per entry tells the
 * `shouldContinue` checkpoint whether new claims are allowed; the handle stays
 * until the runner's promise settles. This is process-local state only — the
 * persisted truth lives in `nightmode.json` and is read via `readNightMode`.
 */
const activeRunners = new Map();

export function registerRunnerHandle(queueDir, handle) {
  const record = { mode: "on", handle, lastError: null };
  activeRunners.set(queueDir, record);
  return record;
}

export function getRunnerRecord(queueDir) {
  return activeRunners.get(queueDir) ?? null;
}

export function clearRunnerHandle(queueDir) {
  activeRunners.delete(queueDir);
}

export function setRunnerMode(queueDir, mode) {
  const record = activeRunners.get(queueDir);
  if (record) record.mode = mode;
}

export function shouldContinue(queueDir) {
  const record = activeRunners.get(queueDir);
  return record ? record.mode === "on" : false;
}

export function createNightModeCheckpoint(queueDir) {
  return () => shouldContinue(queueDir);
}
