import test from "node:test";
import assert from "node:assert/strict";
import { verifySuperYoloMode } from "./verify-super-yolo-mode.mjs";

function fakePane(panes) {
  const calls = [];
  const sleeps = [];
  let i = 0;
  const runCommand = async (command, args = [], options = {}) => {
    calls.push({ command, args: [...args], options });
    const stdout = panes[Math.min(i, panes.length - 1)];
    i += 1;
    return { stdout, stderr: "" };
  };
  const sleep = async (ms) => {
    sleeps.push(ms);
  };
  return { calls, sleeps, runCommand, sleep };
}

test("verified:true as soon as the captured pane matches the super-yolo marker", async () => {
  const fake = fakePane(["", "pi starting...", "Mode set to super-yolo"]);
  const result = await verifySuperYoloMode({
    sessionName: "night-shift-a",
    runCommand: fake.runCommand,
    sleep: fake.sleep,
    maxAttempts: 10,
    intervalMs: 5,
  });
  assert.deepEqual(result, { verified: true, attempts: 3, paneExcerpt: "Mode set to super-yolo" });
  assert.ok(fake.calls.every((c) => c.command === "tmux" && c.args[0] === "capture-pane"));
  assert.ok(fake.calls.every((c) => c.args.includes("night-shift-a") && c.args.includes("-p")));
  assert.deepEqual(fake.sleeps, [5, 5], "sleeps between attempts only");
});

test("verified:false with pane excerpt when the marker never appears within bounds", async () => {
  const fake = fakePane(["pi TUI ready"]);
  const result = await verifySuperYoloMode({
    sessionName: "night-shift-b",
    runCommand: fake.runCommand,
    sleep: fake.sleep,
    maxAttempts: 3,
    intervalMs: 7,
  });
  assert.equal(result.verified, false);
  assert.equal(result.attempts, 3);
  assert.equal(result.paneExcerpt, "pi TUI ready");
  assert.equal(fake.calls.length, 3, "bounded attempts");
  assert.deepEqual(fake.sleeps, [7, 7], "no sleep after the last attempt");
});

test("a custom marker is honored", async () => {
  const fake = fakePane(["confirmacion: modo super yolo activado"]);
  const result = await verifySuperYoloMode({
    sessionName: "s",
    runCommand: fake.runCommand,
    sleep: fake.sleep,
    maxAttempts: 2,
    intervalMs: 1,
    marker: /super yolo activado/i,
  });
  assert.equal(result.verified, true);
  assert.equal(result.attempts, 1);
});

test("validates sessionName and maxAttempts", async () => {
  const fake = fakePane(["x"]);
  await assert.rejects(
    () => verifySuperYoloMode({ sessionName: "", runCommand: fake.runCommand, sleep: fake.sleep }),
    TypeError
  );
  await assert.rejects(
    () => verifySuperYoloMode({ sessionName: "s", runCommand: fake.runCommand, sleep: fake.sleep, maxAttempts: 0 }),
    RangeError
  );
});
