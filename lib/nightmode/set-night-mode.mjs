import { readNightMode } from "./read-night-mode.mjs";
import { writeNightMode } from "./write-night-mode.mjs";
import { registerRunnerHandle } from "./nightmode-registry.mjs";
import { acquireRunnerLease } from "./acquire-runner-lease.mjs";
import { findLiveRunnerLease } from "./find-live-runner-lease.mjs";
import { settleRunner } from "./settle-runner.mjs";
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
 * S3/S4/S5 + G1–G5: turns night mode ON or OFF for a queueDir.
 *
 * - ON returns `alreadyActive` only when the file says `on` AND a live lease
 *   exists. A live lease with the file `off` means a runner is winding down: ON
 *   writes `on` and starts nothing, and that runner sees `on` through the file.
 *   Otherwise ON writes `on`, takes the lease (`nightmode.runner.lock`, flag `wx`),
 *   and starts the runner without awaiting it.
 * - OFF writes `off`. Runners read the file before every claim (G1), so no new
 *   item is claimed, from this process or another. OFF while `off` returns
 *   `alreadyInactive`.
 * - When the runner settles, `settleRunner` writes `off` and releases the lease.
 * - Every write goes through `writeState` (default `writeNightMode`, atomic).
 *   `isProcessAlive` is injectable for tests.
 */
export async function setNightMode({
  queueDir,
  action,
  ownerSessionId,
  now = () => new Date().toISOString(),
  startRunner,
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
  const claimed = await claimRunnerLease({ queueDir: dir, startedAt: updatedAt, isProcessAlive });
  if (!claimed) {
    return readNightMode({ queueDir: dir });
  }

  let running;
  try {
    running = Promise.resolve(startRunner());
  } catch (err) {
    running = Promise.reject(err);
  }
  const record = registerRunnerHandle(dir, running);
  const settle = () => settleRunner({ queueDir: dir, pid: process.pid, ownerSessionId, now, writeState });
  running.then(settle, (err) => {
    record.lastError = err;
    return settle();
  });
  return readNightMode({ queueDir: dir });
}
