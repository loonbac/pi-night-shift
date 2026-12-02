import fs from "node:fs/promises";
import { lockPath } from "./record-path.mjs";
import { RecordLockedError } from "../record-locked-error.mjs";

export async function withRecordLock(queueDir, id, fn) {
  const lock = lockPath(queueDir, id);
  let handle;
  try {
    handle = await fs.open(lock, "wx");
  } catch (err) {
    if (err.code === "EEXIST") throw new RecordLockedError({ id, lockPath: lock });
    throw err;
  }
  try {
    return await fn();
  } finally {
    await handle.close();
    await fs.unlink(lock).catch(() => {});
  }
}
