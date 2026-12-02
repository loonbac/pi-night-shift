import fs from "node:fs/promises";
import { recordPath } from "./internal/record-path.mjs";
import { validateRecord } from "./validate-record.mjs";
import { InvalidRecordError } from "./invalid-record-error.mjs";
import { RecordNotFoundError } from "./record-not-found-error.mjs";

export async function readRecord({ queueDir, id }) {
  const file = recordPath(queueDir, id);
  let raw;
  try {
    raw = await fs.readFile(file, "utf8");
  } catch (err) {
    if (err.code === "ENOENT") throw new RecordNotFoundError({ queueDir, id });
    throw err;
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (err) {
    throw new InvalidRecordError(`Record ${JSON.stringify(id)} is not valid JSON`, { recordId: id, cause: err });
  }
  return validateRecord(parsed);
}
