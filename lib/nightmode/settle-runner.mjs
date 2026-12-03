import { clearRunnerHandle } from "./nightmode-registry.mjs";
import { releaseRunnerLease } from "./release-runner-lease.mjs";
import { toIsoTimestamp } from "./internal/to-iso-timestamp.mjs";

const OFF_WRITE_ATTEMPTS = 2;

/**
 * G5: writes `mode: "off"`, retrying once. `now()` runs inside each attempt (G4).
 */
async function persistOffState({ queueDir, ownerSessionId, now, writeState }) {
  let lastError;
  for (let attempt = 0; attempt < OFF_WRITE_ATTEMPTS; attempt += 1) {
    try {
      const updatedAt = toIsoTimestamp(now);
      await writeState({ queueDir, mode: "off", ownerSessionId, updatedAt });
      return;
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError;
}

/**
 * F2/G4/G5: runs when the runner promise settles (drain, checkpoint stop, or
 * rejection). Persists `off`, then always clears the in-process handle and
 * removes the lease this process owns. It never throws, so a failure here cannot
 * become an unhandled rejection.
 *
 * Documented limit: after two failed off-writes the file can stay `on`. The next
 * ON resumes it, because `on` with no live lease starts a runner.
 */
export async function settleRunner({ queueDir, pid, ownerSessionId, now, writeState }) {
  try {
    await persistOffState({ queueDir, ownerSessionId, now, writeState });
  } catch {
    // Non-fatal by design (see above).
  } finally {
    clearRunnerHandle(queueDir);
    await releaseRunnerLease({ queueDir, pid }).catch(() => {});
  }
}
