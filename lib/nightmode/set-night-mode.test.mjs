import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setNightMode } from "./set-night-mode.mjs";
import { readNightMode } from "./read-night-mode.mjs";
import { writeNightMode } from "./write-night-mode.mjs";
import { getRunnerRecord } from "./nightmode-registry.mjs";
import { createNightModeCheckpoint } from "./public.mjs";

const FIXED_NOW = "2026-12-02T00:00:00.000Z";
const LEASE_FILE = "nightmode.runner.lock";

async function makeTempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function waitFor(condition, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await condition()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

function pendingRunner() {
  let resolve;
  const promise = new Promise((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

async function leaseExists(queueDir) {
  try {
    await fs.access(path.join(queueDir, LEASE_FILE));
    return true;
  } catch {
    return false;
  }
}

async function readLease(queueDir) {
  return JSON.parse(await fs.readFile(path.join(queueDir, LEASE_FILE), "utf8"));
}

async function writeLease(queueDir, lease) {
  await fs.mkdir(queueDir, { recursive: true });
  await fs.writeFile(path.join(queueDir, LEASE_FILE), `${JSON.stringify(lease)}\n`, { flag: "wx" });
}

test("S3: ON writes the on state, starts the runner exactly once, and creates the lease", async () => {
  const root = await makeTempDir("nightmode-on-");
  try {
    const queueDir = path.join(root, "queue");
    const runner = pendingRunner();
    let startCalls = 0;
    const result = await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: () => {
        startCalls += 1;
        return runner.promise;
      },
    });
    assert.equal(startCalls, 1);
    assert.equal(result.mode, "on");
    assert.equal(result.ownerSessionId, "bot-a");
    const persisted = await readNightMode({ queueDir });
    assert.equal(persisted.mode, "on");
    assert.equal(persisted.ownerSessionId, "bot-a");
    assert.equal((await readLease(queueDir)).pid, process.pid);
    runner.resolve();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S3: ON while a live runner exists returns alreadyActive and does not start a second runner", async () => {
  const root = await makeTempDir("nightmode-on-twice-");
  try {
    const queueDir = path.join(root, "queue");
    const runner = pendingRunner();
    let startCalls = 0;
    const startRunner = () => {
      startCalls += 1;
      return runner.promise;
    };
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner });
    const second = await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner });
    assert.equal(second.alreadyActive, true);
    assert.equal(startCalls, 1, "no second runner must be started while a live runner exists");
    runner.resolve();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G2(a)/S3: file on + live lease held by a live pid returns alreadyActive and starts nothing", async () => {
  const root = await makeTempDir("nightmode-g2a-");
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    await writeLease(queueDir, { pid: process.pid, startedAt: FIXED_NOW });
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
    assert.equal(result.alreadyActive, true);
    assert.equal(startCalls, 0, "a live lease must block a second runner across processes");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G2(b)/S3: file on + lease whose pid is dead is stale: ON takes it over, starts once, and owns the lease", async () => {
  const root = await makeTempDir("nightmode-g2b-");
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    await writeLease(queueDir, { pid: 999999, startedAt: FIXED_NOW });
    const runner = pendingRunner();
    let startCalls = 0;
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-b",
      now: () => FIXED_NOW,
      isProcessAlive: async () => false,
      startRunner: () => {
        startCalls += 1;
        return runner.promise;
      },
    });
    assert.equal(startCalls, 1, "a stale lease must not block the takeover");
    assert.equal((await readLease(queueDir)).pid, process.pid, "the stale lease must be replaced by ours");
    runner.resolve();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G2(c)/S5: no lease → ON creates the lease and the runner settle removes it", async () => {
  const root = await makeTempDir("nightmode-g2c-");
  try {
    const queueDir = path.join(root, "queue");
    const runner = pendingRunner();
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: () => runner.promise,
    });
    assert.equal((await readLease(queueDir)).pid, process.pid, "ON must create the lease with our pid");
    runner.resolve();
    const removed = await waitFor(async () => !(await leaseExists(queueDir)));
    assert.equal(removed, true, "settle must remove the lease it owns");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G2(d)/S4: file off while this process's runner is still winding down: ON writes on and does not start a second runner", async () => {
  const root = await makeTempDir("nightmode-g2d-");
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "off", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    await writeLease(queueDir, { pid: process.pid, startedAt: FIXED_NOW });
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
    assert.equal(result.mode, "on");
    assert.equal(startCalls, 0);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G3/S3: ON with queueDir q then ON with q/ starts exactly one runner", async () => {
  const root = await makeTempDir("nightmode-g3-");
  try {
    const queueDir = path.join(root, "queue");
    const runner = pendingRunner();
    let startCalls = 0;
    const startRunner = () => {
      startCalls += 1;
      return runner.promise;
    };
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner });
    const second = await setNightMode({
      queueDir: queueDir + path.sep,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner,
    });
    assert.equal(second.alreadyActive, true);
    assert.equal(startCalls, 1, "trailing separator must not create a second runner key");
    runner.resolve();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S4: OFF stops new claims via the shouldContinue checkpoint; OFF when already off returns alreadyInactive", async () => {
  const root = await makeTempDir("nightmode-off-");
  try {
    const queueDir = path.join(root, "queue");
    const runner = pendingRunner();
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: () => runner.promise,
    });
    const checkpoint = createNightModeCheckpoint(queueDir);
    assert.equal(await checkpoint(), true);
    const off = await setNightMode({ queueDir, action: "off", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal(off.mode, "off");
    assert.equal(await checkpoint(), false);
    const already = await setNightMode({ queueDir, action: "off", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal(already.alreadyInactive, true);
    runner.resolve();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F1/S3: file on with no lease starts the runner once", async () => {
  const root = await makeTempDir("nightmode-f1-");
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    const runner = pendingRunner();
    let startCalls = 0;
    const result = await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: () => {
        startCalls += 1;
        return runner.promise;
      },
    });
    assert.equal(startCalls, 1);
    assert.equal(result.mode, "on");
    runner.resolve();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F2/S4/S5: when the runner resolves, the file becomes off, the record and lease are cleared, and a later ON starts again", async () => {
  const root = await makeTempDir("nightmode-f2-resolve-");
  try {
    const queueDir = path.join(root, "queue");
    const runner = pendingRunner();
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner: () => runner.promise });
    assert.equal((await readNightMode({ queueDir })).mode, "on");
    assert.notEqual(getRunnerRecord(queueDir), null);
    runner.resolve();
    const becameOff = await waitFor(async () => (await readNightMode({ queueDir })).mode === "off");
    assert.equal(becameOff, true, "after a drain the state must be off");
    assert.equal(await waitFor(() => getRunnerRecord(queueDir) === null), true, "record must be cleared");
    assert.equal(await waitFor(async () => !(await leaseExists(queueDir))), true, "lease must be cleared");

    let startCalls = 0;
    const next = pendingRunner();
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: () => {
        startCalls += 1;
        return next.promise;
      },
    });
    assert.equal(startCalls, 1, "ON after a settle must start a new runner");
    next.resolve();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F2/S5: when the runner rejects, the file becomes off, the record and lease are cleared, and a later ON starts again", async () => {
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
    assert.equal(await waitFor(() => getRunnerRecord(queueDir) === null), true, "record must be cleared");
    assert.equal(await waitFor(async () => !(await leaseExists(queueDir))), true, "lease must be cleared");

    let startCalls = 0;
    const next = pendingRunner();
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: () => {
        startCalls += 1;
        return next.promise;
      },
    });
    assert.equal(startCalls, 1, "ON after a reject must start a new runner");
    next.resolve();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G4/S5: a throwing now() during settle is not an unhandled rejection; record and lease are still cleared", async () => {
  const root = await makeTempDir("nightmode-g4-");
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const queueDir = path.join(root, "queue");
    let clockCalls = 0;
    const now = () => {
      clockCalls += 1;
      if (clockCalls > 1) throw new Error("clock broke");
      return FIXED_NOW;
    };
    const runner = pendingRunner();
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now, startRunner: () => runner.promise });
    runner.resolve();
    assert.equal(await waitFor(() => getRunnerRecord(queueDir) === null), true, "record must be cleared");
    assert.equal(await waitFor(async () => !(await leaseExists(queueDir))), true, "lease must be cleared");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(unhandled, [], "no unhandled rejection may escape the settle handler");
  } finally {
    process.off("unhandledRejection", onUnhandled);
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F2/G4: a settle-handler write failure is non-fatal and the record is still cleared", async () => {
  const root = await makeTempDir("nightmode-f2-writefail-");
  try {
    const queueDir = path.join(root, "queue");
    const runner = pendingRunner();
    let writeCount = 0;
    const writeState = async (args) => {
      writeCount += 1;
      if (writeCount > 1) throw new Error("write failed on settle");
      return writeNightMode(args);
    };
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner: () => runner.promise, writeState });
    runner.resolve();
    assert.equal(await waitFor(() => getRunnerRecord(queueDir) === null), true, "record must be cleared even when the settle write fails");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G5/S5: the off write is retried once; a single failure followed by success leaves the file off", async () => {
  const root = await makeTempDir("nightmode-g5a-");
  try {
    const queueDir = path.join(root, "queue");
    const runner = pendingRunner();
    let attempts = 0;
    const writeState = async (args) => {
      attempts += 1;
      if (attempts === 2) throw new Error("transient write failure");
      return writeNightMode(args);
    };
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner: () => runner.promise, writeState });
    runner.resolve();
    const becameOff = await waitFor(async () => (await readNightMode({ queueDir })).mode === "off");
    assert.equal(becameOff, true, "the retry must persist off");
    assert.equal(attempts, 3, "ON write, failed off write, retried off write");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G5/S5: two failed off writes do not throw, clear record and lease, leave the file on, and the next ON resumes", async () => {
  const root = await makeTempDir("nightmode-g5b-");
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const queueDir = path.join(root, "queue");
    const runner = pendingRunner();
    let attempts = 0;
    const writeState = async (args) => {
      attempts += 1;
      if (attempts >= 2) throw new Error("disk gone");
      return writeNightMode(args);
    };
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner: () => runner.promise, writeState });
    runner.resolve();
    assert.equal(await waitFor(() => getRunnerRecord(queueDir) === null), true, "record must be cleared after two failures");
    assert.equal(await waitFor(async () => !(await leaseExists(queueDir))), true, "lease must be cleared after two failures");
    assert.equal(attempts, 3, "ON write plus two off-write attempts");
    assert.equal((await readNightMode({ queueDir })).mode, "on", "the file is left on (documented limit)");

    let startCalls = 0;
    const next = pendingRunner();
    await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
      startRunner: () => {
        startCalls += 1;
        return next.promise;
      },
    });
    assert.equal(startCalls, 1, "file on with no live lease must start a runner on the next ON");
    next.resolve();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.deepEqual(unhandled, [], "no unhandled rejection may escape");
  } finally {
    process.off("unhandledRejection", onUnhandled);
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S5: persistence — a fresh module call reads the same state after it is written", async () => {
  const root = await makeTempDir("nightmode-persist-");
  try {
    const queueDir = path.join(root, "queue");
    const runner = pendingRunner();
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW, startRunner: () => runner.promise });
    const { readNightMode: freshRead } = await import(`./read-night-mode.mjs?fresh=${Date.now()}`);
    const state = await freshRead({ queueDir });
    assert.equal(state.mode, "on");
    assert.equal(state.ownerSessionId, "bot-a");
    runner.resolve();
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S5: atomic write — a throwing writer leaves no state file and no lease behind", async () => {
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
