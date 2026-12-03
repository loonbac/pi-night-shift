import test from "node:test";
import assert from "node:assert/strict";
import * as nightmode from "./public.mjs";
import { readNightMode } from "./read-night-mode.mjs";
import { setNightMode } from "./set-night-mode.mjs";
import { writeNightMode } from "./write-night-mode.mjs";

test("public.mjs exposes the nightmode API", () => {
  assert.equal(nightmode.readNightMode, readNightMode);
  assert.equal(nightmode.setNightMode, setNightMode);
  assert.equal(nightmode.writeNightMode, writeNightMode);
  assert.equal(typeof nightmode.createNightModeCheckpoint, "function");
});
