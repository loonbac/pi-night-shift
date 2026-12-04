import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { finishNightItem, MissingOutcomeFieldError } from "./finish-night-item.mjs";
import { createRecord } from "../queue/create-record.mjs";
import { advanceRecord } from "../queue/advance-record.mjs";

async function mktempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "pump-finish-"));
}

async function seedWorkingItem(dir, id = "item-1") {
  await createRecord({
    queueDir: dir,
    id,
    repositoryPath: "/test/repo",
    objective: "Test objective",
    tokenBudget: 5000,
  });
  await advanceRecord({
    queueDir: dir,
    id,
    event: "CLAIM",
    payload: { ownerSessionId: "sess-A" },
  });
  await advanceRecord({
    queueDir: dir,
    id,
    event: "START",
  });
}

test("finishNightItem completes a working item with commitSha", async () => {
  const dir = await mktempDir();
  try {
    await seedWorkingItem(dir);
    
    const result = await finishNightItem({
      queueDir: dir,
      id: "item-1",
      outcome: "completed",
      commitSha: "abc123",
      decisions: [{ id: "d1", decision: "test" }],
    });

    assert.equal(result.state, "done");
    assert.equal(result.observedCommitSha, "abc123");
    assert.ok(Array.isArray(result.decisions));
    assert.equal(result.decisions.length, 1);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("finishNightItem blocks an item with reason", async () => {
  const dir = await mktempDir();
  try {
    await seedWorkingItem(dir);
    
    const result = await finishNightItem({
      queueDir: dir,
      id: "item-1",
      outcome: "blocked",
      reason: "Need human consent",
    });

    assert.equal(result.state, "blocked");
    assert.equal(result.reason, "Need human consent");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("finishNightItem fails an item with reason", async () => {
  const dir = await mktempDir();
  try {
    await seedWorkingItem(dir);
    
    const result = await finishNightItem({
      queueDir: dir,
      id: "item-1",
      outcome: "failed",
      reason: "Build error",
    });

    assert.equal(result.state, "failed");
    assert.equal(result.reason, "Build error");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("finishNightItem throws MissingOutcomeFieldError when completed without commitSha", async () => {
  const dir = await mktempDir();
  try {
    await seedWorkingItem(dir);
    
    // Read the record before to verify it's unchanged after rejection
    const before = JSON.parse(await fs.readFile(path.join(dir, "item-1.json"), "utf8"));
    
    await assert.rejects(
      () =>
        finishNightItem({
          queueDir: dir,
          id: "item-1",
          outcome: "completed",
          commitSha: undefined,
        }),
      (err) => {
        assert.ok(err instanceof MissingOutcomeFieldError);
        assert.equal(err.field, "commitSha");
        return true;
      }
    );

    // Verify stored data is unchanged
    const after = JSON.parse(await fs.readFile(path.join(dir, "item-1.json"), "utf8"));
    assert.equal(after.state, before.state);
    assert.equal(after.ownerSessionId, before.ownerSessionId);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("finishNightItem throws MissingOutcomeFieldError when blocked without reason", async () => {
  const dir = await mktempDir();
  try {
    await seedWorkingItem(dir);
    
    const before = JSON.parse(await fs.readFile(path.join(dir, "item-1.json"), "utf8"));
    
    await assert.rejects(
      () =>
        finishNightItem({
          queueDir: dir,
          id: "item-1",
          outcome: "blocked",
          reason: "",
        }),
      (err) => {
        assert.ok(err instanceof MissingOutcomeFieldError);
        assert.equal(err.field, "reason");
        return true;
      }
    );

    const after = JSON.parse(await fs.readFile(path.join(dir, "item-1.json"), "utf8"));
    assert.equal(after.state, before.state);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("finishNightItem throws MissingOutcomeFieldError when failed without reason", async () => {
  const dir = await mktempDir();
  try {
    await seedWorkingItem(dir);
    
    const before = JSON.parse(await fs.readFile(path.join(dir, "item-1.json"), "utf8"));
    
    await assert.rejects(
      () =>
        finishNightItem({
          queueDir: dir,
          id: "item-1",
          outcome: "failed",
          reason: undefined,
        }),
      (err) => {
        assert.ok(err instanceof MissingOutcomeFieldError);
        assert.equal(err.field, "reason");
        return true;
      }
    );

    const after = JSON.parse(await fs.readFile(path.join(dir, "item-1.json"), "utf8"));
    assert.equal(after.state, before.state);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("finishNightItem validates outcome parameter", async () => {
  const dir = await mktempDir();
  try {
    await seedWorkingItem(dir);
    
    await assert.rejects(
      () =>
        finishNightItem({
          queueDir: dir,
          id: "item-1",
          outcome: "invalid",
        }),
      TypeError
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("finishNightItem validates inputs", async () => {
  const dir = await mktempDir();
  try {
    await assert.rejects(
      () => finishNightItem({ queueDir: "", id: "item-1", outcome: "completed" }),
      TypeError
    );
    await assert.rejects(
      () => finishNightItem({ queueDir: dir, id: "", outcome: "completed" }),
      TypeError
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("finishNightItem preserves counters after validation failure", async () => {
  const dir = await mktempDir();
  try {
    await seedWorkingItem(dir);
    
    // Get initial file stats
    const statBefore = await fs.stat(path.join(dir, "item-1.json"));
    
    try {
      await finishNightItem({
        queueDir: dir,
        id: "item-1",
        outcome: "completed",
        commitSha: "",
      });
    } catch (err) {
      // Expected to fail
    }
    
    // File should not have been modified
    const statAfter = await fs.stat(path.join(dir, "item-1.json"));
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs, "File should not be modified on validation failure");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
