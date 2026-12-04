import fs from "node:fs/promises";
import { nightModePath } from "./internal/nightmode-path.mjs";
import { normalizeQueueDir } from "./internal/normalize-queue-dir.mjs";

/**
 * S5: reads the persisted night-mode state. A missing or unparsable state
 * file means the mode is on (default); an explicit `off` written by
 * setNightMode is what turns it off. The file is the single source of
 * truth; this read never touches the in-process runner registry.
 */
export async function readNightMode({ queueDir }) {
  const file = nightModePath(normalizeQueueDir(queueDir));
  try {
    const raw = await fs.readFile(file, "utf8");
    const parsed = JSON.parse(raw);
    return {
      mode: parsed.mode === "on" ? "on" : "off",
      ownerSessionId: typeof parsed.ownerSessionId === "string" ? parsed.ownerSessionId : null,
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : null,
    };
  } catch {
    return { mode: "on", ownerSessionId: null, updatedAt: null };
  }
}
