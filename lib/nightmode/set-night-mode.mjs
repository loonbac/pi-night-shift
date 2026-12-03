import { readNightMode } from "./read-night-mode.mjs";
import { writeNightMode } from "./write-night-mode.mjs";
import {
  registerRunnerHandle,
  getRunnerRecord,
  clearRunnerHandle,
  setRunnerMode,
} from "./nightmode-registry.mjs";

function toIsoTimestamp(nowFn) {
  const value = nowFn();
  if (typeof value === "string") return value;
  return new Date(value).toISOString();
}

/**
 * F2: runs when the runner's promise settles (resolve or reject). Persists
 * `mode: "off"` through the injected writer so the file reflects reality after
 * a drain or checkpoint stop, then clears the in-process runner record. A
 * failed off-write is non-fatal and never becomes an unhandled rejection.
 */
async function settleRunner({ queueDir, ownerSessionId, now, writeState }) {
  const updatedAt = toIsoTimestamp(now);
  try {
    await writeState({ queueDir, mode: "off", ownerSessionId, updatedAt });
  } catch {
    // Non-fatal: the runner has ended; a failed off-write must not surface.
  } finally {
    clearRunnerHandle(queueDir);
  }
}

/**
 * S3/S4/S5: turns night mode ON or OFF for a queueDir.
 *
 * - ON writes the `on` state, then starts the runner via the injected
 *   `startRunner` without awaiting it. If a runner is already registered for
 *   this queueDir the checkpoint is revived but no second runner is started.
 *   ON returns `alreadyActive` only when the file is `on` AND a live runner
 *   record exists; a drained queue (file `on`, no record) restarts the runner.
 * - OFF writes the `off` state and flips the in-process checkpoint so no new
 *   item is claimed; the running item finishes. OFF while already `off`
 *   returns the current state with `alreadyInactive`.
 * - When the runner settles (drain, checkpoint stop, or rejection) the state
 *   is persisted as `off` via `writeState` and the record is cleared.
 * - The state file is written atomically via `writeState` (default
 *   `writeNightMode`), which is injectable for tests.
 */
export async function setNightMode({
  queueDir,
  action,
  ownerSessionId,
  now = () => new Date().toISOString(),
  startRunner,
  writeState = writeNightMode,
}) {
  const current = await readNightMode({ queueDir });

  if (action === "on") {
    if (current.mode === "on" && getRunnerRecord(queueDir)) {
      return { ...current, alreadyActive: true };
    }
    const updatedAt = toIsoTimestamp(now);
    await writeState({ queueDir, mode: "on", ownerSessionId, updatedAt });

    const existing = getRunnerRecord(queueDir);
    if (existing) {
      existing.mode = "on";
    } else {
      const running = startRunner();
      const record = registerRunnerHandle(queueDir, running);
      running.then(
        () => settleRunner({ queueDir, ownerSessionId, now, writeState }),
        (err) => {
          record.lastError = err;
          settleRunner({ queueDir, ownerSessionId, now, writeState });
        }
      );
    }
    return readNightMode({ queueDir });
  }

  if (action === "off") {
    if (current.mode === "off") {
      return { ...current, alreadyInactive: true };
    }
    const updatedAt = toIsoTimestamp(now);
    await writeState({ queueDir, mode: "off", ownerSessionId, updatedAt });
    setRunnerMode(queueDir, "off");
    return readNightMode({ queueDir });
  }

  throw new TypeError(`setNightMode requires action "on" or "off", got ${JSON.stringify(action)}`);
}
