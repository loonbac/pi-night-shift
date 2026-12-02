import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { advanceRecord } from "./advance-record.mjs";
import { createRecord } from "./create-record.mjs";
import { IllegalTransitionError } from "./illegal-transition-error.mjs";
import { RecordLockedError } from "./record-locked-error.mjs";

async function mktempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "queue-advance-"));
}

test("advanceRecord applies a legal transition and persists it", async () => {
  const dir = await mktempDir();
  try {
    await createRecord({ queueDir: dir, id: "item-1", repositoryPath: "/repo", objective: "x", tokenBudget: 10 });
    const claimed = await advanceRecord({ queueDir: dir, id: "item-1", event: "CLAIM", payload: { ownerSessionId: "s" } });
    assert.equal(claimed.state, "claimed");
    const working = await advanceRecord({ queueDir: dir, id: "item-1", event: "START" });
    assert.equal(working.state, "working");
    const onDisk = JSON.parse(await fs.readFile(path.join(dir, "item-1.json"), "utf8"));
    assert.equal(onDisk.state, "working");
    assert.deepEqual(await fs.readdir(dir), ["item-1.json"]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("advanceRecord rejects an illegal transition and leaves the stored file unchanged", async () => {
  const dir = await mktempDir();
  try {
    await createRecord({ queueDir: dir, id: "item-1", repositoryPath: "/repo", objective: "x", tokenBudget: 10 });
    const before = await fs.readFile(path.join(dir, "item-1.json"), "utf8");
    await assert.rejects(() => advanceRecord({ queueDir: dir, id: "item-1", event: "START" }), IllegalTransitionError);
    assert.equal(await fs.readFile(path.join(dir, "item-1.json"), "utf8"), before);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("advanceRecord fails with RecordLockedError while another runner holds the lock", async () => {
  const dir = await mktempDir();
  try {
    await createRecord({ queueDir: dir, id: "item-1", repositoryPath: "/repo", objective: "x", tokenBudget: 10 });
    await fs.writeFile(path.join(dir, "item-1.lock"), "");
    const before = await fs.readFile(path.join(dir, "item-1.json"), "utf8");
    await assert.rejects(
      () => advanceRecord({ queueDir: dir, id: "item-1", event: "CLAIM", payload: { ownerSessionId: "s" } }),
      RecordLockedError
    );
    assert.equal(await fs.readFile(path.join(dir, "item-1.json"), "utf8"), before);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
