import fs from "node:fs/promises";
import { nightModeLeasePath } from "./internal/nightmode-lease-path.mjs";
import { normalizeQueueDir } from "./internal/normalize-queue-dir.mjs";

/**
 * G2: reads `<queueDir>/nightmode.runner.lock`. Returns null when there is no
 * lease. An unparsable lease is returned with `pid: null` so the caller treats
 * it as stale instead of blocking every future ON.
 */
export async function readRunnerLease({ queueDir }) {
  const file = nightModeLeasePath(normalizeQueueDir(queueDir));
  let raw;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
  try {
    const parsed = JSON.parse(raw);
    const pid = Number.isInteger(parsed.pid) && parsed.pid > 0 ? parsed.pid : null;
    return { pid, startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : null };
  } catch {
    return { pid: null, startedAt: null };
  }
}
