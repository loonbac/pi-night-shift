import test from "node:test";
import assert from "node:assert/strict";
import * as runner from "./public.mjs";
import { runNightShift } from "./run-night-shift.mjs";

test("public.mjs exposes runNightShift and its run alias", () => {
  assert.equal(typeof runner.runNightShift, "function");
  assert.equal(runner.runNightShift, runNightShift);
  assert.equal(runner.run, runNightShift);
});
