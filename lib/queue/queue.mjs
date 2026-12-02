import fs from "node:fs/promises";
import path from "node:path";

export async function claimRecord(recordId, queueDir) {
  const queuedPath = path.join(queueDir, `${recordId}.queued.json`);
  const claimedPath = path.join(queueDir, `${recordId}.claimed.json`);

  try {
    await fs.rename(queuedPath, claimedPath);
    return true;
  } catch (err) {
    if (err.code === "ENOENT") return false; // File doesn't exist (already claimed or not found)
    throw err;
  }
}
