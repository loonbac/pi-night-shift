import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setNightMode } from "./set-night-mode.mjs";
import { readNightMode } from "./read-night-mode.mjs";
import { writeNightMode } from "./write-night-mode.mjs";
import { createNightModeCheckpoint } from "./public.mjs";

const FIXED_NOW = "2026-12-02T00:00:00.000Z";
const LEASE_FILE = "nightmode.runner.lock";

async function makeTempDir(prefix) {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix));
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

test("S2: ON writes the on state and takes the lease, and starts nothing", async () => {
  const root = await makeTempDir("nightmode-on-");
  try {
    const queueDir = path.join(root, "queue");
    const result = await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
    });
    assert.equal(result.mode, "on");
    assert.equal(result.ownerSessionId, "bot-a");
    const persisted = await readNightMode({ queueDir });
    assert.equal(persisted.mode, "on");
    assert.equal(persisted.ownerSessionId, "bot-a");
    assert.equal((await readLease(queueDir)).pid, process.pid);
    assert.deepEqual(await fs.readdir(queueDir), [LEASE_FILE, "nightmode.json"].sort(), "ON writes state and lease only");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S2: ON while the on state and a live lease exist returns alreadyActive and writes nothing", async () => {
  const root = await makeTempDir("nightmode-on-twice-");
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    await writeLease(queueDir, { pid: process.pid, startedAt: FIXED_NOW });
    const result = await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal(result.alreadyActive, true);
    assert.equal(result.ownerSessionId, "bot-a");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G2(a)/S4: on file + live lease held by a live pid returns alreadyActive and takes no second lease", async () => {
  const root = await makeTempDir("nightmode-g2a-");
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    await writeLease(queueDir, { pid: process.pid, startedAt: FIXED_NOW });
    const result = await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal(result.alreadyActive, true);
    assert.equal((await readLease(queueDir)).pid, process.pid, "the live lease must be left untouched");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G2(b)/S4: on file + lease whose pid is dead is stale: ON takes it over and owns the lease", async () => {
  const root = await makeTempDir("nightmode-g2b-");
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    await writeLease(queueDir, { pid: 999999, startedAt: FIXED_NOW });
    const result = await setNightMode({
      queueDir,
      action: "on",
      ownerSessionId: "bot-b",
      now: () => FIXED_NOW,
      isProcessAlive: async () => false,
    });
    assert.equal(result.mode, "on");
    assert.equal(result.ownerSessionId, "bot-b");
    assert.equal((await readLease(queueDir)).pid, process.pid, "the stale lease must be replaced by ours");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G2(c)/S4: no lease → ON creates the lease with our pid", async () => {
  const root = await makeTempDir("nightmode-g2c-");
  try {
    const queueDir = path.join(root, "queue");
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal((await readLease(queueDir)).pid, process.pid, "ON must create the lease with our pid");
    assert.equal(await leaseExists(queueDir), true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G2(d)/S4: file off while another session's lease is live: ON writes on and takes no second lease", async () => {
  const root = await makeTempDir("nightmode-g2d-");
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "off", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    await writeLease(queueDir, { pid: process.pid, startedAt: "2026-12-01T00:00:00.000Z" });
    const result = await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal(result.mode, "on");
    assert.equal((await readLease(queueDir)).startedAt, "2026-12-01T00:00:00.000Z", "the existing lease must be left alone");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("G3/S4: ON with queueDir q then ON with q/ is the same queue and stays alreadyActive", async () => {
  const root = await makeTempDir("nightmode-g3-");
  try {
    const queueDir = path.join(root, "queue");
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    const second = await setNightMode({
      queueDir: queueDir + path.sep,
      action: "on",
      ownerSessionId: "bot-a",
      now: () => FIXED_NOW,
    });
    assert.equal(second.alreadyActive, true, "trailing separator must not create a second queue key");
    assert.equal(await leaseExists(queueDir), true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S2/S4: OFF stops new claims via the checkpoint, writes only off, and leaves the lease alone", async () => {
  const root = await makeTempDir("nightmode-off-");
  try {
    const queueDir = path.join(root, "queue");
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    const checkpoint = createNightModeCheckpoint(queueDir);
    assert.equal(await checkpoint(), true);
    const off = await setNightMode({ queueDir, action: "off", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal(off.mode, "off");
    assert.equal(await checkpoint(), false);
    assert.equal(await leaseExists(queueDir), true, "OFF writes the state only; the lease stays with its holder");
    const already = await setNightMode({ queueDir, action: "off", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal(already.alreadyInactive, true);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("F1/S2: file on with no lease takes the lease and starts nothing", async () => {
  const root = await makeTempDir("nightmode-f1-");
  try {
    const queueDir = path.join(root, "queue");
    await writeNightMode({ queueDir, mode: "on", ownerSessionId: "bot-a", updatedAt: FIXED_NOW });
    const result = await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    assert.equal(result.mode, "on");
    assert.equal((await readLease(queueDir)).pid, process.pid);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("S5: persistence — a fresh module call reads the same state after it is written", async () => {
  const root = await makeTempDir("nightmode-persist-");
  try {
    const queueDir = path.join(root, "queue");
    await setNightMode({ queueDir, action: "on", ownerSessionId: "bot-a", now: () => FIXED_NOW });
    const { readNightMode: freshRead } = await import(`./read-night-mode.mjs?fresh=${Date.now()}`);
    const state = await freshRead({ queueDir });
    assert.equal(state.mode, "on");
    assert.equal(state.ownerSessionId, "bot-a");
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

test("S2/S4: setNightMode rejects an invalid action", async () => {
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
