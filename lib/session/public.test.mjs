import test from "node:test";
import assert from "node:assert/strict";
import * as pub from "./public.mjs";

test("public.mjs exports the launch API, worktree helpers, mode verifier and all named errors", () => {
  assert.equal(typeof pub.launch, "function");
  assert.equal(pub.launch, pub.launchSession, "launch is an alias of launchSession");
  assert.equal(typeof pub.launchSession, "function");
  assert.equal(typeof pub.verifySuperYoloMode, "function");
  assert.equal(typeof pub.createWorktree, "function");
  assert.equal(typeof pub.removeWorktree, "function");
  for (const name of [
    "HeadlessSessionUnsupportedError",
    "TmuxUnavailableError",
    "ModeVerificationError",
    "WorktreeError",
  ]) {
    assert.equal(typeof pub[name], "function", `${name} must be exported`);
    assert.ok(pub[name].prototype instanceof Error, `${name} must extend Error`);
    assert.equal(new pub[name]({ reason: "r" }).name, name);
  }
});
