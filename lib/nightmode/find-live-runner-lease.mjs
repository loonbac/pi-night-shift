import { readRunnerLease } from "./read-runner-lease.mjs";
import { removeRunnerLease } from "./remove-runner-lease.mjs";
import { defaultIsProcessAlive } from "./internal/default-is-process-alive.mjs";

/**
 * G2: returns the lease when its pid is alive. A lease with a dead or invalid
 * pid is stale: it is removed and null is returned.
 */
export async function findLiveRunnerLease({ queueDir, isProcessAlive = defaultIsProcessAlive }) {
  const lease = await readRunnerLease({ queueDir });
  if (lease === null) return null;
  if (lease.pid !== null && (await isProcessAlive(lease.pid))) return lease;
  await removeRunnerLease({ queueDir });
  return null;
}
