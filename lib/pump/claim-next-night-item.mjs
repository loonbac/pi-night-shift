import { readNightMode } from "../nightmode/read-night-mode.mjs";
import { findLiveRunnerLease } from "../nightmode/find-live-runner-lease.mjs";
import { listRecords } from "../queue/list-records.mjs";
import { claimRecord } from "../queue/claim-record.mjs";
import { buildNightPreamble } from "../preamble/build-night-preamble.mjs";

const DEFAULT_IS_PROCESS_ALIVE = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/**
 * Claims the next queued item for night work inside the current Pi session.
 * 
 * Refuses unless night mode is `on` and this session holds (or can take) the runner lease.
 * Returns `{ item, brief }` or `{ item: null, reason }` with a stable machine string.
 */
export async function claimNextNightItem({
  queueDir,
  ownerSessionId,
  isProcessAlive = DEFAULT_IS_PROCESS_ALIVE,
}) {
  if (typeof queueDir !== "string" || queueDir.length === 0) {
    throw new TypeError("queueDir must be a non-empty string");
  }
  if (typeof ownerSessionId !== "string" || ownerSessionId.length === 0) {
    throw new TypeError("ownerSessionId must be a non-empty string");
  }

  // S4: Check night mode is on
  const nightMode = await readNightMode({ queueDir });
  if (nightMode.mode !== "on") {
    return { item: null, reason: "night-mode-off" };
  }

  // S4: Ensure this session holds the lease or can take it
  // Check both the lease (process alive) and the ownerSessionId in nightmode.json
  const liveLease = await findLiveRunnerLease({ queueDir, isProcessAlive });
  if (liveLease && nightMode.ownerSessionId !== ownerSessionId) {
    return { item: null, reason: "another-owner" };
  }

  // Find next queued item
  const records = await listRecords({ queueDir });
  const queuedItems = records.filter((r) => r.state === "queued");
  if (queuedItems.length === 0) {
    return { item: null, reason: "queue-empty" };
  }

  // Claim the first queued item atomically
  const nextItem = queuedItems[0];
  try {
    const claimed = await claimRecord({ queueDir, id: nextItem.id, ownerSessionId });
    
    // Build the worker brief
    const branchName = claimed.branch ?? `night-shift/${claimed.id}`;
    const preamble = buildNightPreamble({
      itemId: claimed.id,
      repositoryPath: claimed.repositoryPath,
      branchName,
      objective: claimed.objective,
      ...(claimed.tokenBudget !== undefined ? { tokenBudget: claimed.tokenBudget } : {}),
    });

    const brief = {
      id: claimed.id,
      objective: claimed.objective,
      repositoryPath: claimed.repositoryPath,
      branch: branchName,
      preamble,
      ...(claimed.tokenBudget !== undefined ? { tokenBudget: claimed.tokenBudget } : {}),
    };

    return { item: claimed, brief };
  } catch (err) {
    if (err.name === "RecordAlreadyClaimedError") {
      // Another session claimed it between our check and claim
      return { item: null, reason: "already-claimed" };
    }
    throw err;
  }
}
