import test from "node:test";
import assert from "node:assert/strict";
import { WORK_ITEM_STATES } from "./work-item-states.mjs";

test("WORK_ITEM_STATES is the frozen exact state list", () => {
  assert.deepEqual([...WORK_ITEM_STATES], [
    "queued",
    "claimed",
    "working",
    "blocked",
    "review",
    "failed",
    "done",
  ]);
  assert.ok(Object.isFrozen(WORK_ITEM_STATES));
});
