import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { nightModePath } from "./internal/nightmode-path.mjs";
import { normalizeQueueDir } from "./internal/normalize-queue-dir.mjs";

export { nightModePath };

/**
 * S5: writes the night-mode state atomically: a temp file inside the same
 * queueDir is written first, then renamed over `nightmode.json`. If the rename
 * fails the temp file is removed, so a partial state is never left behind.
 */
export async function writeNightMode({ queueDir, mode, ownerSessionId, updatedAt }) {
  const dir = normalizeQueueDir(queueDir);
  await fs.mkdir(dir, { recursive: true });
  const tmpPath = path.join(dir, `.nightmode.${process.pid}.${randomUUID()}.tmp`);
  const payload = `${JSON.stringify({ mode, ownerSessionId, updatedAt }, null, 2)}\n`;
  await fs.writeFile(tmpPath, payload, { flag: "wx" });
  try {
    await fs.rename(tmpPath, nightModePath(dir));
  } catch (err) {
    await fs.unlink(tmpPath).catch(() => {});
    throw err;
  }
}
