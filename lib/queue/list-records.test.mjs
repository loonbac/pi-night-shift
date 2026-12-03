import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { listRecords } from "./list-records.mjs";
import { InvalidRecordError } from "./invalid-record-error.mjs";

async function mktempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "queue-list-"));
}

const rec = (id) =>
  JSON.stringify({ id, repositoryPath: "/repo", objective: "x", state: "queued", ownerSessionId: null, tokenBudget: 10 });

test("listRecords on a missing directory returns []", async () => {
  const dir = path.join(os.tmpdir(), `queue-list-missing-${process.pid}-${Date.now()}`);
  assert.deepEqual(await listRecords({ queueDir: dir }), []);
});

test("listRecords returns all records sorted by id and ignores lock/tmp files", async () => {
  const dir = await mktempDir();
  try {
    await fs.writeFile(path.join(dir, "b.json"), rec("b"));
    await fs.writeFile(path.join(dir, "a.json"), rec("a"));
    await fs.writeFile(path.join(dir, "a.lock"), "");
    await fs.writeFile(path.join(dir, ".hidden.tmp"), "x");
    const records = await listRecords({ queueDir: dir });
    assert.deepEqual(records.map((r) => r.id), ["a", "b"]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("listRecords ignores the night-mode state file nightmode.json and lists only real records", async () => {
  const dir = await mktempDir();
  try {
    await fs.writeFile(path.join(dir, "a.json"), rec("a"));
    await fs.writeFile(path.join(dir, "nightmode.json"), JSON.stringify({ mode: "on", ownerSessionId: "bot-a", updatedAt: "2026-12-02T00:00:00Z" }));
    const records = await listRecords({ queueDir: dir });
    assert.deepEqual(records.map((r) => r.id), ["a"]);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("listRecords rejects when any record is invalid", async () => {
  const dir = await mktempDir();
  try {
    await fs.writeFile(path.join(dir, "a.json"), rec("a"));
    await fs.writeFile(path.join(dir, "bad.json"), JSON.stringify({ id: "bad" }));
    await assert.rejects(() => listRecords({ queueDir: dir }), InvalidRecordError);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});
