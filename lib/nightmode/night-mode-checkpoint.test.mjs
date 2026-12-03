import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createNightModeCheckpoint, writeNightMode } from "./public.mjs";

const FIXED_NOW = "2026-12-02T00:00:00.000Z";

test("G1/S4: the checkpoint reads nightmode.json on every call, independent of any in-process flag", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nightmode-checkpoint-"));
  try {
    const queueDir = path.join(root, "queue");
    const checkpoint = createNightModeCheckpoint(queueDir);
    assert.equal(await checkpoint(), false, "a missing state file means off");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    assert.equal(await checkpoint(), true, "a file written on by any process must be seen");
    await writeNightMode({ queueDir, mode: "off", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    assert.equal(await checkpoint(), false, "a file written off by any process must stop claims");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
