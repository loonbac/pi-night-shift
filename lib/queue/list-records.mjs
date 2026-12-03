import fs from "node:fs/promises";
import { readRecord } from "./read-record.mjs";

// S5: `nightmode.json` lives in the queue directory but is not a work-item record.
// It is owned by `lib/nightmode/` (state file, written atomically).
const NIGHT_MODE_STATE_FILE = "nightmode.json";

export async function listRecords({ queueDir }) {
  let entries;
  try {
    entries = await fs.readdir(queueDir, { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  const ids = entries
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith(".json") &&
        !entry.name.startsWith(".") &&
        entry.name !== NIGHT_MODE_STATE_FILE
    )
    .map((entry) => entry.name.slice(0, -".json".length))
    .sort();
  const records = [];
  for (const id of ids) {
    records.push(await readRecord({ queueDir, id }));
  }
  return records;
}
