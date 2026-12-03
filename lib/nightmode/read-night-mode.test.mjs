import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readNightMode } from "./read-night-mode.mjs";
import { writeNightMode } from "./write-night-mode.mjs";

test("S5: readNightMode returns off for a missing state file", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nightmode-read-"));
  try {
    const state = await readNightMode({ queueDir: path.join(root, "no-such-queue") });
    assert.deepEqual(state, { mode: "off", ownerSessionId: null, updatedAt: null });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S5: readNightMode reads a written on state back", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "nightmode-read2-"));
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: "2026-12-02T00:00:00Z" });
    const state = await readNightMode({ queueDir });
    assert.equal(state.mode, "on");
    assert.equal(state.ownerSessionId, "bot-a");
    assert.equal(state.updatedAt, "2026-12-02T00:00:00Z");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
