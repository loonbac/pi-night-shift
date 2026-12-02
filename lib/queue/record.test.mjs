import test from "node:test";
import assert from "node:assert/strict";
import { transition, States } from "./record.mjs";

test("transition from queued to claimed", () => {
  const record = { id: 1, state: States.QUEUED };
  const updated = transition(record, "CLAIM");
  assert.equal(updated.state, States.CLAIMED);
});

test("illegal transition fails", () => {
  const record = { id: 1, state: States.DONE };
  assert.throws(() => transition(record, "START"), /Illegal transition/);
});
