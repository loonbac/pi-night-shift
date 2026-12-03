import test from "node:test";
import assert from "node:assert/strict";
import {
  registerRunnerHandle,
  getRunnerRecord,
  clearRunnerHandle,
  setRunnerMode,
  shouldContinue,
  createNightModeCheckpoint,
} from "./nightmode-registry.mjs";

let seq = 0;
function uniqueQueueDir() {
  seq += 1;
  return `/tmp/nightmode-registry-unit-${Date.now()}-${seq}`;
}

test("S3/S4: registry starts inactive for an unknown queueDir", () => {
  assert.equal(shouldContinue(uniqueQueueDir()), false);
  assert.equal(getRunnerRecord(uniqueQueueDir()), null);
});

test("S3: registerRunnerHandle marks the queueDir active and its checkpoint returns true", () => {
  const queueDir = uniqueQueueDir();
  const handle = new Promise(() => {});
  registerRunnerHandle(queueDir, handle);
  assert.equal(shouldContinue(queueDir), true);
  assert.equal(createNightModeCheckpoint(queueDir)(), true);
  clearRunnerHandle(queueDir);
});

test("S4: setRunnerMode(off) makes shouldContinue return false while the handle stays until cleared", () => {
  const queueDir = uniqueQueueDir();
  const handle = new Promise(() => {});
  registerRunnerHandle(queueDir, handle);
  setRunnerMode(queueDir, "off");
  assert.equal(shouldContinue(queueDir), false);
  assert.notEqual(getRunnerRecord(queueDir), null, "handle must remain until the runner settles");
  clearRunnerHandle(queueDir);
  assert.equal(getRunnerRecord(queueDir), null);
});
