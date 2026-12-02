import test from "node:test";
import assert from "node:assert/strict";
import { WATCHDOG_OUTCOMES } from "./watchdog-outcomes.mjs";

test("WATCHDOG_OUTCOMES is a frozen list of exactly completed, blocked, failed", () => {
  assert.ok(Array.isArray(WATCHDOG_OUTCOMES));
  assert.deepEqual([...WATCHDOG_OUTCOMES], ["completed", "blocked", "failed"]);
  assert.ok(Object.isFrozen(WATCHDOG_OUTCOMES));
  assert.throws(() => {
    WATCHDOG_OUTCOMES.push("other");
  }, TypeError);
});
