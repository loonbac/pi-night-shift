import fs from "node:fs/promises";
import { readRecord } from "./read-record.mjs";

export async function listRecords({ queueDir }) {
  let entries;
  try {
    entries = await fs.readdir(queueDir, { withFileTypes: true });
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  const ids = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json") && !entry.name.startsWith("."))
    .map((entry) => entry.name.slice(0, -".json".length))
    .sort();
  const records = [];
  for (const id of ids) {
    records.push(await readRecord({ queueDir, id }));
  }
  return records;
}
