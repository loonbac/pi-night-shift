import { readRunnerLease } from "./read-runner-lease.mjs";
import { removeRunnerLease } from "./remove-runner-lease.mjs";

/** G2: removes the lease only when it still names `pid` (our own runner). */
export async function releaseRunnerLease({ queueDir, pid }) {
  const lease = await readRunnerLease({ queueDir });
  if (lease === null || lease.pid !== pid) return false;
  await removeRunnerLease({ queueDir });
  return true;
}
