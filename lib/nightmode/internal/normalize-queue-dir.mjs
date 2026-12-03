import path from "node:path";

/**
 * G3: one key for a queueDir everywhere (registry, lease, state file, extension
 * default). `path.resolve` makes it absolute and strips trailing separators
 * (except at the filesystem root), so `q`, `q/` and `./q` name the same queue.
 */
export function normalizeQueueDir(queueDir) {
  if (typeof queueDir !== "string" || queueDir.length === 0) {
    throw new TypeError(`queueDir must be a non-empty string, got ${JSON.stringify(queueDir)}`);
  }
  return path.resolve(queueDir);
}
