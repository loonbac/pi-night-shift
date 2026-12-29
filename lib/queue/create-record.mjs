import fs from "node:fs/promises";
import { recordPath } from "./internal/record-path.mjs";
import { serializeRecord, tempRecordPath } from "./internal/write-record.mjs";
import { validateRecord } from "./validate-record.mjs";
import { RecordAlreadyExistsError } from "./record-already-exists-error.mjs";

export async function createRecord({ queueDir, id, repositoryPath, objective, tokenBudget, ...optional }) {
  await fs.mkdir(queueDir, { recursive: true });
  const now = new Date().toISOString();
  const record = validateRecord({
    id,
    repositoryPath,
    objective,
    state: "queued",
    ownerSessionId: null,
    ...(tokenBudget !== undefined ? { tokenBudget } : {}),
    createdAt: now,
    updatedAt: now,
    ...optional,
  });

  const target = recordPath(queueDir, record.id);
  const tmpPath = tempRecordPath(queueDir, record.id);
  await fs.writeFile(tmpPath, serializeRecord(record), { flag: "wx" });
  try {
    // link(2) fails with EEXIST if the target already exists: atomic create, never an overwrite.
    await fs.link(tmpPath, target);
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    if (err.code === "EEXIST") throw new RecordAlreadyExistsError({ queueDir, id: record.id });
    throw err;
  }
  await fs.unlink(tmpPath).catch(() => {});
  return record;
}
