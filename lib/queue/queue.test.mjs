import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { claimRecord } from "./queue.mjs";
import os from "node:os";

test("atomic claim", async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "queue-test-"));
  const recordId = "1";
  const queuedPath = path.join(tmpDir, `${recordId}.queued.json`);
  await fs.writeFile(queuedPath, "{}");

  const claimed = await claimRecord(recordId, tmpDir);
  assert.equal(claimed, true);
  
  const claimedPath = path.join(tmpDir, `${recordId}.claimed.json`);
  assert.equal(await fs.access(claimedPath).then(() => true).catch(() => false), true);

  const claimedAgain = await claimRecord(recordId, tmpDir);
  assert.equal(claimedAgain, false);
});
