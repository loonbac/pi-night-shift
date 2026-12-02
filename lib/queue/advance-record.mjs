import { withRecordLock } from "./internal/with-record-lock.mjs";
import { writeRecordAtomic } from "./internal/write-record.mjs";
import { readRecord } from "./read-record.mjs";
import { transitionRecord } from "./transition-record.mjs";

export async function advanceRecord({ queueDir, id, event, payload }) {
  return withRecordLock(queueDir, id, async () => {
    const record = await readRecord({ queueDir, id });
    const next = transitionRecord(record, event, payload);
    await writeRecordAtomic(queueDir, next);
    return next;
  });
}
