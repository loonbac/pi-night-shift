import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import * as registry from "./nightmode-registry.mjs";

const { registerRunnerHandle, getRunnerRecord, clearRunnerHandle } = registry;

let seq = 0;
function uniqueQueueDir() {
  seq += 1;
  return `/tmp/nightmode-registry-unit-${Date.now()}-${seq}`;
}

test("S3: registry holds at most one handle per queueDir and clears it", () => {
  const queueDir = uniqueQueueDir();
  assert.equal(getRunnerRecord(queueDir), null);
  const first = new Promise(() => {});
  const second = new Promise(() => {});
  registerRunnerHandle(queueDir, first);
  registerRunnerHandle(queueDir, second);
  assert.equal(getRunnerRecord(queueDir).handle, second);
  clearRunnerHandle(queueDir);
  assert.equal(getRunnerRecord(queueDir), null);
});

test("G3: registry keys normalize trailing separators, so q and q/ share one record", () => {
  const queueDir = uniqueQueueDir();
  registerRunnerHandle(queueDir, new Promise(() => {}));
  assert.notEqual(getRunnerRecord(queueDir + path.sep), null);
  clearRunnerHandle(queueDir + path.sep);
  assert.equal(getRunnerRecord(queueDir), null);
});

test("G1: the registry carries no in-process mode flag; file state is the only decision input", () => {
  assert.equal("setRunnerMode" in registry, false);
  assert.equal("shouldContinue" in registry, false);
});
