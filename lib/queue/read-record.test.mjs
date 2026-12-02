import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { readRecord } from "./read-record.mjs";
import { InvalidRecordError } from "./invalid-record-error.mjs";
import { RecordNotFoundError } from "./record-not-found-error.mjs";

async function mktempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "queue-read-"));
}

const valid = {
  id: "item-1",
  repositoryPath: "/repo",
  objective: "x",
  state: "queued",
  ownerSessionId: null,
  tokenBudget: 10,
};

test("readRecord returns a validated record", async () => {
  const dir = await mktempDir();
  try {
    await fs.writeFile(path.join(dir, "item-1.json"), JSON.stringify(valid));
    assert.deepEqual(await readRecord({ queueDir: dir, id: "item-1" }), valid);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("readRecord on a missing file throws RecordNotFoundError", async () => {
  const dir = await mktempDir();
  try {
    await assert.rejects(
      () => readRecord({ queueDir: dir, id: "nope" }),
      (err) => {
        assert.ok(err instanceof RecordNotFoundError);
        assert.equal(err.name, "RecordNotFoundError");
        assert.equal(err.id, "nope");
        return true;
      }
    );
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("readRecord on corrupted JSON throws InvalidRecordError and leaves the stored file untouched", async () => {
  const dir = await mktempDir();
  try {
    const file = path.join(dir, "item-1.json");
    await fs.writeFile(file, "{not json");
    const before = await fs.readFile(file, "utf8");
    await assert.rejects(() => readRecord({ queueDir: dir, id: "item-1" }), InvalidRecordError);
    assert.equal(await fs.readFile(file, "utf8"), before);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("readRecord on a record missing required fields throws InvalidRecordError and leaves the stored file untouched", async () => {
  const dir = await mktempDir();
  try {
    const file = path.join(dir, "item-1.json");
    await fs.writeFile(file, JSON.stringify({ id: "item-1", state: "queued" }));
    const before = await fs.readFile(file, "utf8");
    await assert.rejects(() => readRecord({ queueDir: dir, id: "item-1" }), InvalidRecordError);
    assert.equal(await fs.readFile(file, "utf8"), before);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
