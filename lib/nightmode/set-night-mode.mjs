import { readNightMode } from "./read-night-mode.mjs";
import { writeNightMode } from "./write-night-mode.mjs";
import { acquireRunnerLease } from "./acquire-runner-lease.mjs";
import { findLiveRunnerLease } from "./find-live-runner-lease.mjs";
import { defaultIsProcessAlive } from "./internal/default-is-process-alive.mjs";
import { normalizeQueueDir } from "./internal/normalize-queue-dir.mjs";
import { toIsoTimestamp } from "./internal/to-iso-timestamp.mjs";

const LEASE_ATTEMPTS = 2;

/**
 * G2: takes the cross-process lease. Returns true when this process created it,
 * false when a live runner already holds it. A stale lease is removed by
 * `findLiveRunnerLease`, then the `wx` create is retried.
 */
async function claimRunnerLease({ queueDir, startedAt, isProcessAlive }) {
  for (let attempt = 0; attempt < LEASE_ATTEMPTS; attempt += 1) {
    try {
      await acquireRunnerLease({ queueDir, pid: process.pid, startedAt });
      return true;
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
    }
    if (await findLiveRunnerLease({ queueDir, isProcessAlive })) return false;
  }
  return false;
}

/**
 * S2/S3/S4 (night-shift-in-session): turns night mode ON or OFF for a queueDir.
 *
 * - ON writes `on` and takes the cross-process lease (`nightmode.runner.lock`,
 *   flag `wx`). It starts nothing: the queue is pumped by the Pi session the
 *   human already opened, which calls the pump steps itself.
 * - ON returns `alreadyActive` only when the file says `on` AND a live lease
 *   exists. A live lease with the file `off` means another session is winding
 *   down: ON writes `on`, takes no second lease, and that session sees `on`
 *   through the file.
 * - OFF writes `off` and nothing else. Both processes read the file before every
 *   claim, so no new item is claimed; the lease stays with the session that holds
 *   it until that process exits, when the dead pid makes it stale.
 * - OFF while `off` returns `alreadyInactive`.
 * - Every write goes through `writeState` (default `writeNightMode`, atomic).
 *   `isProcessAlive` is injectable for tests.
 */
export async function setNightMode({
  queueDir,
  action,
  ownerSessionId,
  now = () => new Date().toISOString(),
  writeState = writeNightMode,
  isProcessAlive = defaultIsProcessAlive,
}) {
  const dir = normalizeQueueDir(queueDir);
  if (action !== "on" && action !== "off") {
    throw new TypeError(`setNightMode requires action "on" or "off", got ${JSON.stringify(action)}`);
  }
  const current = await readNightMode({ queueDir: dir });

  if (action === "off") {
    if (current.mode === "off") {
      return { ...current, alreadyInactive: true };
    }
    await writeState({ queueDir: dir, mode: "off", ownerSessionId, updatedAt: toIsoTimestamp(now) });
    return readNightMode({ queueDir: dir });
  }

  const live = await findLiveRunnerLease({ queueDir: dir, isProcessAlive });
  if (current.mode === "on" && live) {
    return { ...current, alreadyActive: true };
  }
  const updatedAt = toIsoTimestamp(now);
  await writeState({ queueDir: dir, mode: "on", ownerSessionId, updatedAt });
  if (live) {
    return readNightMode({ queueDir: dir });
  }
  await claimRunnerLease({ queueDir: dir, startedAt: updatedAt, isProcessAlive });
  return readNightMode({ queueDir: dir });
}
