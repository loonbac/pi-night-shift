import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { recordPath } from "./record-path.mjs";

export function serializeRecord(record) {
  return `${JSON.stringify(record, null, 2)}\n`;
}

export function tempRecordPath(queueDir, id) {
  return path.join(queueDir, `.${id}.${process.pid}.${randomUUID()}.tmp`);
}

export async function writeRecordAtomic(queueDir, record) {
  const tmpPath = tempRecordPath(queueDir, record.id);
  await fs.writeFile(tmpPath, serializeRecord(record), { flag: "wx" });
  try {
    await fs.rename(tmpPath, recordPath(queueDir, record.id));
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}
