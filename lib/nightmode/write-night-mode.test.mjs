import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeNightMode, nightModePath } from "./write-night-mode.mjs";

test("S5: writeNightMode writes the on atomically via temp file + rename and leaves no temp files", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nightmode-write-"));
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: "2026-12-02T00:00:00Z" });
    const raw = await fs.readFile(nightModePath(queueDir), "utf8");
    const parsed = JSON.parse(raw);
    assert.equal(parsed.mode, "on");
    assert.equal(parsed.ownerSessionId, "bot-a");
    const files = await fs.readdir(queueDir);
    assert.equal(files.length, 1, "only nightmode.json must remain, no .tmp leftovers");
    assert.ok(!files[0].includes(".tmp"));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
