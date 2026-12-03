import fs from "node:fs/promises";
import { nightModeLeasePath } from "./internal/nightmode-lease-path.mjs";
import { normalizeQueueDir } from "./internal/normalize-queue-dir.mjs";

/** Removes the lease unconditionally. Used only for a stale lease (dead pid). */
export async function removeRunnerLease({ queueDir }) {
  await fs.unlink(nightModeLeasePath(normalizeQueueDir(queueDir))).catch((err) => {
    if (err.code !== "ENOENT") throw err;
  });
}
