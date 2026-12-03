import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setNightMode } from "./set-night-mode.mjs";
import { readNightMode } from "./read-night-mode.mjs";
import { writeNightMode } from "./write-night-mode.mjs";
import { createNightModeCheckpoint, getRunnerRecord } from "./nightmode-registry.mjs";

const FIXED_NOW = "2026-12-02T00:00:00.000Z";

async function makeTempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function flushMicrotasks() {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

async function waitFor(condition, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

test("S3: ON writes the on state and starts the runner exactly once", async () => {
  const root = await makeTempDir("nightmode-on-");
  try {
    const queueDir = path.join(root, "queue");
    let startCalls = 0;
    const result = await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: async () => {
        startCalls += 1;
      },
    });
    assert.equal(startCalls, 1);
    assert.equal(result.mode, "on");
    assert.equal(result.ownerSessionId, "bot-a");
    const persisted = await readNightMode({ queueDir });
    assert.equal(persisted.mode, "on");
    assert.equal(persisted.ownerSessionId, "bot-a");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S3: ON while a live runner record exists returns alreadyActive and does not start a second runner", async () => {
  const root = await makeTempDir("nightmode-on-twice-");
  try {
    const queueDir = path.join(root, "queue");
    let startCalls = 0;
    let resolveRunner;
    const runnerPromise = new Promise((resolve) => {
      resolveRunner = resolve;
    });
    const startRunner = () => {
      startCalls += 1;
      return runnerPromise;
    };
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner });
    assert.equal(startCalls, 1);
    const second = await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner });
    assert.equal(second.alreadyActive, true);
    assert.equal(startCalls, 1, "no second runner must be started while a live runner record exists");
    resolveRunner();
    await runnerPromise;
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F1: ON resumes when the file says on but no live runner record exists — startRunner is called once", async () => {
  const root = await makeTempDir("nightmode-f1-");
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    assert.equal(getRunnerRecord(queueDir), null, "precondition: no live runner record");
    let startCalls = 0;
    const result = await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: async () => {
        startCalls += 1;
      },
    });
    assert.equal(startCalls, 1, "ON must start the runner when the file is on but no live runner exists");
    assert.equal(result.mode, "on");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S4: OFF stops new claims via the shouldContinue checkpoint; OFF when already off returns alreadyInactive", async () => {
  const root = await makeTempDir("nightmode-off-");
  try {
    const queueDir = path.join(root, "queue");
    let resolveRunner;
    const runnerPromise = new Promise((resolve) => {
      resolveRunner = resolve;
    });
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: () => runnerPromise,
    });
    const checkpoint = createNightModeCheckpoint(queueDir);
    assert.equal(checkpoint(), true);
    const off = await setNightMode({ queueDir, action: "off", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal(off.mode, "off");
    assert.equal(checkpoint(), false);
    const already = await setNightMode({ queueDir, action: "off", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal(already.alreadyInactive, true);
    resolveRunner();
    await runnerPromise;
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F2: when the runner resolves, the persisted state becomes off and the record is cleared", async () => {
  const root = await makeTempDir("nightmode-f2-resolve-");
  try {
    const queueDir = path.join(root, "queue");
    let resolveRunner;
    const runnerPromise = new Promise((resolve) => {
      resolveRunner = resolve;
    });
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner: () => runnerPromise });
    assert.equal((await readNightMode({ queueDir })).mode, "on");
    assert.notEqual(getRunnerRecord(queueDir), null, "record must exist while the runner is live");
    resolveRunner();
    await runnerPromise;
    const becameOff = await waitFor(async () => (await readNightMode({ queueDir })).mode === "off");
    assert.equal(becameOff, true, "after a drain the state must be off");
    const cleared = await waitFor(() => getRunnerRecord(queueDir) === null);
    assert.equal(cleared, true, "record must be cleared when the runner settles");

    // Afterwards, ON starts a fresh runner.
    let startCalls = 0;
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: async () => {
        startCalls += 1;
      },
    });
    assert.equal(startCalls, 1, "ON after a settle must start a new runner");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F2: when the runner rejects, the persisted state becomes off and the record is cleared", async () => {
  const root = await makeTempDir("nightmode-f2-reject-");
  try {
    const queueDir = path.join(root, "queue");
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: () => Promise.reject(new Error("runner crashed")),
    });
    const becameOff = await waitFor(async () => (await readNightMode({ queueDir })).mode === "off");
    assert.equal(becameOff, true, "after a rejection the state must be off");
    const cleared = await waitFor(() => getRunnerRecord(queueDir) === null);
    assert.equal(cleared, true, "record must be cleared when the runner rejects");

    // Afterwards, ON starts a fresh runner.
    let startCalls = 0;
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: async () => {
        startCalls += 1;
      },
    });
    assert.equal(startCalls, 1, "ON after a reject must start a new runner");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F2: a settle-handler write failure is non-fatal and the record is still cleared", async () => {
  const root = await makeTempDir("nightmode-f2-writefail-");
  try {
    const queueDir = path.join(root, "queue");
    let resolveRunner;
    const runnerPromise = new Promise((resolve) => {
      resolveRunner = resolve;
    });
    let writeCount = 0;
    const writeState = async (args) => {
      writeCount += 1;
      if (writeCount > 1) throw new Error("write failed on settle");
      return writeNightMode(args);
    };
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner: () => runnerPromise, writeState });
    resolveRunner();
    await runnerPromise;
    const cleared = await waitFor(() => getRunnerRecord(queueDir) === null);
    assert.equal(cleared, true, "record must be cleared even when the settle write fails");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S5: persistence — a fresh module call reads the same state after it is written", async () => {
  const root = await makeTempDir("nightmode-persist-");
  try {
    const queueDir = path.join(root, "queue");
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner: async () => {} });
    const { readNightMode: freshRead } = await import(`./read-night-mode.mjs?fresh=${Date.now()}`);
    const state = await freshRead({ queueDir });
    assert.equal(state.mode, "on");
    assert.equal(state.ownerSessionId, "bot-a");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S5: atomic write — a throwing writer leaves no state file behind", async () => {
  const root = await makeTempDir("nightmode-atomic-");
  try {
    const queueDir = path.join(root, "queue");
    await fs.mkdir(queueDir, { recursive: true });
    const throwingWriter = async () => {
      throw new Error("disk failure");
    };
    await assert.rejects(
      () =>
        setNightMode({
          queueDir,
          action: "on",
          ownerSessionId: "bot-a",
          now: () => FIXED_NOW,
          startRunner: async () => {},
          writeState: throwingWriter,
        }),
      /disk failure/
    );
    const files = await fs.readdir(queueDir);
    assert.deepEqual(files, []);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S3/S4: setNightMode rejects an invalid action", async () => {
  const root = await makeTempDir("nightmode-invalid-");
  try {
    const queueDir = path.join(root, "queue");
    await assert.rejects(
      () => setNightMode({ queueDir, action: "sideways", ownerSessionId: "bot-a", now: () => FIXED_NOW }),
      /action/
    );
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
