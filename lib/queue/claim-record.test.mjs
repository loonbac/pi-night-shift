import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { claimRecord } from "./claim-record.mjs";
import { createRecord } from "./create-record.mjs";
import { advanceRecord } from "./advance-record.mjs";
import { InvalidRecordError } from "./invalid-record-error.mjs";
import { RecordAlreadyClaimedError } from "./record-already-claimed-error.mjs";
import { RecordNotFoundError } from "./record-not-found-error.mjs";

async function mktempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "queue-claim-"));
}

async function seedQueued(dir, id = "item-1") {
  await createRecord({ queueDir: dir, id, repositoryPath: "/repo", objective: "Ship it", tokenBudget: 1000 });
}

test("claimRecord transitions queued -> claimed and persists it", async () => {
  const dir = await mktempDir();
  try {
    await seedQueued(dir);
    const claimed = await claimRecord({ queueDir: dir, id: "item-1", ownerSessionId: "sess-A" });
    assert.equal(claimed.state, "claimed");
    assert.equal(claimed.ownerSessionId, "sess-A");
    const onDisk = JSON.parse(await fs.readFile(path.join(dir, "item-1.json"), "utf8"));
    assert.equal(onDisk.state, "claimed");
    assert.equal(onDisk.ownerSessionId, "sess-A");
    assert.deepEqual(await fs.readdir(dir), ["item-1.json"]); // lock file removed
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("a second claim fails with RecordAlreadyClaimedError and does not touch the stored file", async () => {
  const dir = await mktempDir();
  try {
    await seedQueued(dir);
    await claimRecord({ queueDir: dir, id: "item-1", ownerSessionId: "sess-A" });
    const before = await fs.readFile(path.join(dir, "item-1.json"), "utf8");
    await assert.rejects(
      () => claimRecord({ queueDir: dir, id: "item-1", ownerSessionId: "sess-B" }),
      (err) => {
        assert.ok(err instanceof RecordAlreadyClaimedError);
        assert.equal(err.name, "RecordAlreadyClaimedError");
        assert.equal(err.id, "item-1");
        return true;
      }
    );
    assert.equal(await fs.readFile(path.join(dir, "item-1.json"), "utf8"), before);
    assert.equal(JSON.parse(before).ownerSessionId, "sess-A");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("claiming a record that is not queued fails with RecordAlreadyClaimedError", async () => {
  const dir = await mktempDir();
  try {
    await seedQueued(dir);
    await advanceRecord({ queueDir: dir, id: "item-1", event: "CLAIM", payload: { ownerSessionId: "sess-A" } });
    await advanceRecord({ queueDir: dir, id: "item-1", event: "START" });
    await assert.rejects(
      () => claimRecord({ queueDir: dir, id: "item-1", ownerSessionId: "sess-B" }),
      RecordAlreadyClaimedError
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("claimRecord requires a non-empty ownerSessionId", async () => {
  const dir = await mktempDir();
  try {
    await seedQueued(dir);
    await assert.rejects(() => claimRecord({ queueDir: dir, id: "item-1", ownerSessionId: "" }), InvalidRecordError);
    await assert.rejects(() => claimRecord({ queueDir: dir, id: "item-1", ownerSessionId: 42 }), InvalidRecordError);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("claiming a missing record throws RecordNotFoundError", async () => {
  const dir = await mktempDir();
  try {
    await assert.rejects(() => claimRecord({ queueDir: dir, id: "ghost", ownerSessionId: "s" }), RecordNotFoundError);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("10 concurrent claims: exactly one winner, nine RecordAlreadyClaimedError, disk shows the winner", async () => {
  const dir = await mktempDir();
  try {
    await seedQueued(dir);
    const owners = Array.from({ length: 10 }, (_, i) => `session-${i}`);
    const results = await Promise.allSettled(
      owners.map((ownerSessionId) => claimRecord({ queueDir: dir, id: "item-1", ownerSessionId }))
    );
    const fulfilled = results.filter((r) => r.status === "fulfilled");
    const rejected = results.filter((r) => r.status === "rejected");
    assert.equal(fulfilled.length, 1, `expected exactly 1 fulfilled, got ${fulfilled.length}`);
    assert.equal(rejected.length, 9);
    for (const r of rejected) {
      assert.ok(r.reason instanceof RecordAlreadyClaimedError, `expected RecordAlreadyClaimedError, got ${r.reason}`);
    }
    const winner = fulfilled[0].value;
    assert.ok(owners.includes(winner.ownerSessionId));
    const onDisk = JSON.parse(await fs.readFile(path.join(dir, "item-1.json"), "utf8"));
    assert.equal(onDisk.state, "claimed");
    assert.equal(onDisk.ownerSessionId, winner.ownerSessionId);
    const leftovers = (await fs.readdir(dir)).filter((f) => f.endsWith(".lock") || f.endsWith(".tmp"));
    assert.deepEqual(leftovers, []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
