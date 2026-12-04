import { readRecord } from "../queue/read-record.mjs";
import { transitionRecord } from "../queue/transition-record.mjs";
import { writeRecordAtomic } from "../queue/internal/write-record.mjs";
import { withRecordLock } from "../queue/internal/with-record-lock.mjs";
import { WORK_ITEM_STATES } from "../queue/work-item-states.mjs";

const VALID_OUTCOMES = new Set(["completed", "blocked", "failed"]);

/**
 * Named error for missing required fields in finishNightItem.
 */
export class MissingOutcomeFieldError extends Error {
  constructor(message, { itemId, field } = {}) {
    super(message);
    this.name = "MissingOutcomeFieldError";
    this.itemId = itemId;
    this.field = field;
  }
}

/**
 * Records the outcome of a night work item and transitions it through the queue state machine.
 * 
 * - `completed` requires a `commitSha`
 * - `blocked` and `failed` require a `reason`
 * - Validates outcome against queue's state vocabulary
 * - Transitions through queue module (never writes JSON directly)
 * - Records the SHA observed at outcome time
 */
export async function finishNightItem({
  queueDir,
  id,
  outcome,
  commitSha,
  reason,
  decisions,
  ownerSessionId,
}) {
  if (typeof queueDir !== "string" || queueDir.length === 0) {
    throw new TypeError("queueDir must be a non-empty string");
  }
  if (typeof id !== "string" || id.length === 0) {
    throw new TypeError("id must be a non-empty string");
  }
  if (!VALID_OUTCOMES.has(outcome)) {
    throw new TypeError(`outcome must be one of: ${[...VALID_OUTCOMES].join(", ")}`);
  }

  // Validate required fields based on outcome
  if (outcome === "completed" && (typeof commitSha !== "string" || commitSha.length === 0)) {
    throw new MissingOutcomeFieldError("completed outcome requires a commitSha", { itemId: id, field: "commitSha" });
  }
  if ((outcome === "blocked" || outcome === "failed") && (typeof reason !== "string" || reason.length === 0)) {
    throw new MissingOutcomeFieldError(`${outcome} outcome requires a reason`, { itemId: id, field: "reason" });
  }

  // Read current record under lock
  return await withRecordLock(queueDir, id, async () => {
    const record = await readRecord({ queueDir, id });
    
    // Determine target state and event based on outcome
    let event;
    let payload = {};
    
    if (outcome === "completed") {
      // completed -> transition to done via SUBMIT_REVIEW then APPROVE
      // For simplicity, we'll use a direct transition approach
      // The record should be in working or claimed state
      if (record.state === "working" || record.state === "claimed") {
        event = "SUBMIT_REVIEW";
        payload = {
          branch: record.branch,
          prUrl: "",
          decisions: decisions ?? [],
          verification: {
            status: "PASS",
            commitSha,
            method: "manual",
          },
        };
      } else if (record.state === "review") {
        event = "APPROVE";
      } else {
        throw new TypeError(`Cannot complete item in state: ${record.state}`);
      }
    } else if (outcome === "blocked") {
      event = "BLOCK";
      payload = { reason, branch: record.branch, decisions: decisions ?? [] };
    } else if (outcome === "failed") {
      event = "FAIL";
      payload = { reason };
    }

    // Apply first transition
    const afterFirst = transitionRecord(record, event, payload);
    
    // If completed and we did SUBMIT_REVIEW, also do APPROVE
    let final;
    if (outcome === "completed" && event === "SUBMIT_REVIEW") {
      final = transitionRecord(afterFirst, "APPROVE", {});
    } else {
      final = afterFirst;
    }

    // Record the SHA observed at outcome time
    if (commitSha) {
      final.observedCommitSha = commitSha;
    }

    // Write atomically
    await writeRecordAtomic(queueDir, final);
    return final;
  });
}
