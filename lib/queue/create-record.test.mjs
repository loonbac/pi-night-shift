import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRecord } from "./create-record.mjs";
import { readRecord } from "./read-record.mjs";
import { InvalidRecordError } from "./invalid-record-error.mjs";
import { RecordAlreadyExistsError } from "./record-already-exists-error.mjs";

async function mktempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "queue-create-"));
}

test("createRecord writes <id>.json with queued state and timestamps", async () => {
  const dir = await mktempDir();
  try {
    const rec = await createRecord({
      queueDir: dir,
      id: "item-1",
      repositoryPath: "/repo",
      objective: "Ship it",
      tokenBudget: 1000,
    });
    assert.equal(rec.state, "queued");
    assert.equal(rec.ownerSessionId, null);
    assert.ok(rec.createdAt);
    assert.equal(rec.createdAt, rec.updatedAt);
    const raw = JSON.parse(await fs.readFile(path.join(dir, "item-1.json"), "utf8"));
    assert.deepEqual(raw, JSON.parse(JSON.stringify(rec)));
    assert.deepEqual(await readRecord({ queueDir: dir, id: "item-1" }), rec);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("createRecord rejects invalid input without creating a file", async () => {
  const dir = await mktempDir();
  try {
    await assert.rejects(
      () => createRecord({ queueDir: dir, id: "item-1", repositoryPath: "/repo", objective: "", tokenBudget: 1000 }),
      InvalidRecordError
    );
    await assert.rejects(
      () => createRecord({ queueDir: dir, id: "item-1", repositoryPath: "/repo", objective: "x", tokenBudget: 0 }),
      InvalidRecordError
    );
    assert.deepEqual(await fs.readdir(dir), []);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("createRecord refuses to overwrite an existing record", async () => {
  const dir = await mktempDir();
  try {
    await createRecord({ queueDir: dir, id: "item-1", repositoryPath: "/repo", objective: "first", tokenBudget: 1000 });
    const before = await fs.readFile(path.join(dir, "item-1.json"), "utf8");
    await assert.rejects(
      () => createRecord({ queueDir: dir, id: "item-1", repositoryPath: "/repo", objective: "second", tokenBudget: 2000 }),
      RecordAlreadyExistsError
    );
    assert.equal(await fs.readFile(path.join(dir, "item-1.json"), "utf8"), before);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
