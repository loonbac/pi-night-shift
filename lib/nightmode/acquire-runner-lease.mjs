import fs from "node:fs/promises";
import { nightModeLeasePath } from "./internal/nightmode-lease-path.mjs";
import { normalizeQueueDir } from "./internal/normalize-queue-dir.mjs";

/**
 * G2: creates the lease with flag `wx`. Throws the EEXIST error when another
 * runner already holds it; the caller then re-reads and applies the liveness rule.
 */
export async function acquireRunnerLease({ queueDir, pid, startedAt }) {
  const dir = normalizeQueueDir(queueDir);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(nightModeLeasePath(dir), `${JSON.stringify({ pid, startedAt }, null, 2)}\n`, { flag: "wx" });
}
