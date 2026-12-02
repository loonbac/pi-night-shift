import { withRecordLock } from "./internal/with-record-lock.mjs";
import { writeRecordAtomic } from "./internal/write-record.mjs";
import { readRecord } from "./read-record.mjs";
import { transitionRecord } from "./transition-record.mjs";
import { InvalidRecordError } from "./invalid-record-error.mjs";
import { RecordAlreadyClaimedError } from "./record-already-claimed-error.mjs";
import { RecordLockedError } from "./record-locked-error.mjs";

export async function claimRecord({ queueDir, id, ownerSessionId }) {
  if (typeof ownerSessionId !== "string" || ownerSessionId.length === 0) {
    throw new InvalidRecordError("claimRecord requires a non-empty ownerSessionId", { recordId: id });
  }
  try {
    return await withRecordLock(queueDir, id, async () => {
      const record = await readRecord({ queueDir, id });
      if (record.state !== "queued" || record.ownerSessionId !== null) {
        throw new RecordAlreadyClaimedError({
          id,
          state: record.state,
          ownerSessionId: record.ownerSessionId,
        });
      }
      const claimed = transitionRecord(record, "CLAIM", { ownerSessionId });
      await writeRecordAtomic(queueDir, claimed);
      return claimed;
    });
  } catch (err) {
    if (err instanceof RecordLockedError) {
      throw new RecordAlreadyClaimedError({ id, state: null, ownerSessionId: null });
    }
    throw err;
  }
}
