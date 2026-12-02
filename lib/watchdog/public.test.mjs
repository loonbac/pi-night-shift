import test from "node:test";
import assert from "node:assert/strict";
import * as watchdog from "./public.mjs";
import { watchItem } from "./watch-item.mjs";
import { revertItemWorktree } from "./revert-item-worktree.mjs";
import { runBoundedQueuePass } from "./run-bounded-queue-pass.mjs";

test("public.mjs exposes the T4 API with its aliases", () => {
  assert.equal(watchdog.watch, watchItem);
  assert.equal(watchdog.watchItem, watchItem);
  assert.equal(watchdog.discardWorktreeOnRevert, revertItemWorktree);
  assert.equal(watchdog.revertItemWorktree, revertItemWorktree);
  assert.equal(watchdog.advanceOnBlocked, runBoundedQueuePass);
  assert.equal(watchdog.runBoundedQueuePass, runBoundedQueuePass);
  assert.ok(Array.isArray(watchdog.WATCHDOG_OUTCOMES));
  assert.ok(Object.isFrozen(watchdog.WATCHDOG_OUTCOMES));
  assert.deepEqual([...watchdog.WATCHDOG_OUTCOMES], ["completed", "blocked", "failed"]);
  assert.equal(typeof watchdog.InvalidWatchdogConfigError, "function");
  const err = new watchdog.InvalidWatchdogConfigError("bad", { field: "maxRepairRounds" });
  assert.equal(err.name, "InvalidWatchdogConfigError");
  assert.equal(err.field, "maxRepairRounds");
});
