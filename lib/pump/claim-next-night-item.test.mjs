import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { claimNextNightItem } from "./claim-next-night-item.mjs";
import { setNightMode } from "../nightmode/set-night-mode.mjs";
import { createRecord } from "../queue/create-record.mjs";
import { writeNightMode } from "../nightmode/write-night-mode.mjs";

async function mktempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "pump-claim-"));
}

async function seedQueuedItem(dir, id = "item-1") {
  await createRecord({
    queueDir: dir,
    id,
    repositoryPath: "/test/repo",
    objective: "Test objective",
    tokenBudget: 5000,
  });
}

async function turnOnNightMode(dir, ownerSessionId) {
  await writeNightMode({
    queueDir: dir,
    mode: "on",
    ownerSessionId,
    updatedAt: new Date().toISOString(),
  });
}

async function createLeaseForPid(dir, pid) {
  const leasePath = path.join(dir, "nightmode.runner.lock");
  await fs.writeFile(
    leasePath,
    JSON.stringify({ pid, startedAt: new Date().toISOString() }, null, 2) + "\n"
  );
}

// Mock isProcessAlive that returns true for specific PIDs
function mockIsProcessAlive(targetPid) {
  return (pid) => pid === targetPid;
}

test("claimNextNightItem refuses when night mode is off", async () => {
  const dir = await mktempDir();
  try {
    await seedQueuedItem(dir);
    await setNightMode({ queueDir: dir, action: "off", ownerSessionId: "sess-A" });
    const result = await claimNextNightItem({
      queueDir: dir,
      ownerSessionId: "sess-A",
      isProcessAlive: mockIsProcessAlive(process.pid),
    });
    assert.equal(result.item, null);
    assert.equal(result.reason, "night-mode-off");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("claimNextNightItem returns queue-empty when no queued items exist", async () => {
  const dir = await mktempDir();
  try {
    // Turn on night mode manually without triggering runner lifecycle
    await turnOnNightMode(dir, "sess-A");
    const result = await claimNextNightItem({
      queueDir: dir,
      ownerSessionId: "sess-A",
      isProcessAlive: mockIsProcessAlive(process.pid),
    });
    assert.equal(result.item, null);
    assert.equal(result.reason, "queue-empty");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("claimNextNightItem claims a queued item and returns brief", async () => {
  const dir = await mktempDir();
  try {
    await seedQueuedItem(dir);
    await turnOnNightMode(dir, "sess-A");

    const result = await claimNextNightItem({
      queueDir: dir,
      ownerSessionId: "sess-A",
      isProcessAlive: mockIsProcessAlive(process.pid),
    });

    assert.ok(result.item !== null);
    assert.equal(result.item.id, "item-1");
    assert.equal(result.item.state, "claimed");
    assert.equal(result.item.ownerSessionId, "sess-A");
    assert.ok(result.brief !== undefined);
    assert.equal(result.brief.id, "item-1");
    assert.equal(result.brief.objective, "Test objective");
    assert.equal(result.brief.repositoryPath, "/test/repo");
    assert.ok(result.brief.branch.includes("item-1"));
    assert.ok(result.brief.preamble.includes("Test objective"));
    assert.equal(result.brief.tokenBudget, 5000);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a second session sees no queued items after first session claims", async () => {
  const dir = await mktempDir();
  try {
    await seedQueuedItem(dir);
    await turnOnNightMode(dir, "sess-A");

    // First session claims successfully
    const result1 = await claimNextNightItem({
      queueDir: dir,
      ownerSessionId: "sess-A",
      isProcessAlive: mockIsProcessAlive(process.pid),
    });
    assert.ok(result1.item !== null);
    assert.equal(result1.item.ownerSessionId, "sess-A");
    assert.equal(result1.item.state, "claimed");

    // Second session sees no queued items (the item is now claimed)
    const result2 = await claimNextNightItem({
      queueDir: dir,
      ownerSessionId: "sess-B",
      isProcessAlive: mockIsProcessAlive(process.pid),
    });
    assert.equal(result2.item, null);
    // Could be queue-empty or another-owner depending on lease state
    assert.ok(result2.reason === "queue-empty" || result2.reason === "another-owner");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("concurrent claims for the same queue result in exactly one claimed item", async () => {
  const dir = await mktempDir();
  try {
    await seedQueuedItem(dir);
    await turnOnNightMode(dir, "sess-A");

    // Fire two claims concurrently
    const [result1, result2] = await Promise.allSettled([
      claimNextNightItem({
        queueDir: dir,
        ownerSessionId: "sess-A",
        isProcessAlive: mockIsProcessAlive(process.pid),
      }),
      claimNextNightItem({
        queueDir: dir,
        ownerSessionId: "sess-A",
        isProcessAlive: mockIsProcessAlive(process.pid),
      }),
    ]);

    // Exactly one should succeed with an item, the other should fail
    const results = [result1, result2].map((r) => r.value);
    const succeeded = results.filter((r) => r.item !== null);
    const failed = results.filter((r) => r.item === null);

    assert.equal(succeeded.length, 1, "Exactly one claim should succeed");
    assert.equal(failed.length, 1, "Exactly one claim should fail");
    assert.equal(failed[0].reason, "already-claimed");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("claimNextNightItem refuses when another session holds the lease", async () => {
  const dir = await mktempDir();
  try {
    await seedQueuedItem(dir);
    
    // Turn on night mode for sess-A and create a lease for a different PID
    await turnOnNightMode(dir, "sess-A");
    await createLeaseForPid(dir, 99999); // Fake PID that we'll pretend is alive

    // sess-B tries to claim but doesn't hold the lease (PID 99999 is "alive")
    const result = await claimNextNightItem({
      queueDir: dir,
      ownerSessionId: "sess-B",
      isProcessAlive: mockIsProcessAlive(99999),
    });
    
    assert.equal(result.item, null);
    assert.equal(result.reason, "another-owner");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("claimNextNightItem validates inputs", async () => {
  const dir = await mktempDir();
  try {
    await assert.rejects(
      () => claimNextNightItem({ queueDir: "", ownerSessionId: "sess-A" }),
      TypeError
    );
    await assert.rejects(
      () => claimNextNightItem({ queueDir: dir, ownerSessionId: "" }),
      TypeError
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
