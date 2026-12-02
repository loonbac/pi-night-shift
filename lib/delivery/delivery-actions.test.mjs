import test from "node:test";
import assert from "node:assert/strict";
import { PERMITTED_DELIVERY_ACTIONS, FORBIDDEN_DELIVERY_ACTIONS, DEFAULT_BRANCHES } from "./delivery-actions.mjs";

test("PERMITTED_DELIVERY_ACTIONS is frozen and exactly commit, push, open-pr (S11)", () => {
  assert.ok(Object.isFrozen(PERMITTED_DELIVERY_ACTIONS));
  assert.deepEqual([...PERMITTED_DELIVERY_ACTIONS], ["commit", "push", "open-pr"]);
});

test("FORBIDDEN_DELIVERY_ACTIONS is frozen and exactly the human-only actions (S12)", () => {
  assert.ok(Object.isFrozen(FORBIDDEN_DELIVERY_ACTIONS));
  assert.deepEqual([...FORBIDDEN_DELIVERY_ACTIONS], ["merge", "deploy", "release", "close-issue", "force-push"]);
});

test("DEFAULT_BRANCHES is frozen and covers main and master", () => {
  assert.ok(Object.isFrozen(DEFAULT_BRANCHES));
  assert.deepEqual([...DEFAULT_BRANCHES], ["main", "master"]);
});

test("permitted and forbidden sets are disjoint", () => {
  for (const action of PERMITTED_DELIVERY_ACTIONS) {
    assert.ok(!FORBIDDEN_DELIVERY_ACTIONS.includes(action));
  }
});
