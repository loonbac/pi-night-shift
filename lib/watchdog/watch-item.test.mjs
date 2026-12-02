import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { watchItem } from "./watch-item.mjs";
import { InvalidWatchdogConfigError } from "./invalid-watchdog-config-error.mjs";
import { createRecord, advanceRecord, readRecord } from "../queue/public.mjs";

function fakeClock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
    get time() {
      return t;
    },
  };
}

function scriptedPoller(snapshots) {
  const calls = [];
  let i = 0;
  const pollSession = () => {
    calls.push(i);
    const snapshot = snapshots[Math.min(i, snapshots.length - 1)];
    i += 1;
    return snapshot;
  };
  return { pollSession, calls };
}

async function mktempDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "watchdog-"));
}

async function workingRecord(queueDir, id = "item-1") {
  await createRecord({ queueDir, id, repositoryPath: "/repo", objective: "x", tokenBudget: 10 });
  await advanceRecord({ queueDir, id, event: "CLAIM", payload: { ownerSessionId: "session-1" } });
  await advanceRecord({ queueDir, id, event: "START" });
}

test("watchItem returns completed within bounds and advances the queue", async () => {
  const clock = fakeClock();
  const { pollSession } = scriptedPoller([
    { status: "working", repairRound: 1, lastActivityAt: clock.now() },
    { status: "repairing", repairRound: 2, lastActivityAt: clock.now() },
    { status: "completed", reason: "unit checks green" },
  ]);
  const sleeps = [];
  const result = await watchItem({
    itemId: "item-1",
    pollSession,
    maxRepairRounds: 3,
    inactivityTimeoutMs: 60_000,
    pollIntervalMs: 500,
    now: clock.now,
    sleep: async (ms) => {
      sleeps.push(ms);
      await clock.sleep(ms);
    },
  });
  assert.equal(result.outcome, "completed");
  assert.equal(result.advanceQueue, true);
  assert.equal(result.observedRepairRounds, 2);
  assert.equal(result.polls, 3);
  assert.equal(result.reason, "unit checks green");
  assert.deepEqual(sleeps, [500, 500], "sleeps only between polls, never after a terminal snapshot");
  assert.equal(result.queueTransitioned, false, "no queueDir given, nothing to transition");
});

test("repair-round cap exhaustion blocks the item, records the cause and transitions the queue record", async () => {
  const dir = await mktempDir();
  try {
    await workingRecord(dir);
    const clock = fakeClock();
    const { pollSession, calls } = scriptedPoller([
      { status: "repairing", repairRound: 1, lastActivityAt: clock.now() },
      { status: "repairing", repairRound: 2, lastActivityAt: clock.now() }, // == cap: still allowed
      { status: "repairing", repairRound: 3, lastActivityAt: clock.now() }, // > cap: exhausted
      { status: "completed" },
    ]);
    const result = await watchItem({
      itemId: "item-1",
      queueDir: dir,
      pollSession,
      maxRepairRounds: 2,
      inactivityTimeoutMs: 60_000,
      pollIntervalMs: 100,
      now: clock.now,
      sleep: clock.sleep,
    });
    assert.equal(result.outcome, "blocked", "default exhaustionOutcome is blocked");
    assert.equal(result.advanceQueue, true);
    assert.equal(result.observedRepairRounds, 3);
    assert.equal(result.polls, 3);
    assert.equal(calls.length, 3, "stops polling at exhaustion; the completed snapshot is never consumed");
    assert.match(result.reason, /repairRound 3/);
    assert.match(result.reason, /maxRepairRounds 2/);
    assert.equal(result.queueTransitioned, true);
    assert.equal(result.recordState, "blocked");
    const onDisk = await readRecord({ queueDir: dir, id: "item-1" });
    assert.equal(onDisk.state, "blocked");
    assert.equal(onDisk.reason, result.reason, "observed cause is persisted on the record");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("exhaustionOutcome: failed marks the item and the queue record as failed", async () => {
  const dir = await mktempDir();
  try {
    await workingRecord(dir);
    const clock = fakeClock();
    const { pollSession } = scriptedPoller([{ status: "repairing", repairRound: 5, lastActivityAt: clock.now() }]);
    const result = await watchItem({
      itemId: "item-1",
      queueDir: dir,
      pollSession,
      maxRepairRounds: 2,
      inactivityTimeoutMs: 60_000,
      pollIntervalMs: 100,
      now: clock.now,
      sleep: clock.sleep,
      exhaustionOutcome: "failed",
    });
    assert.equal(result.outcome, "failed");
    assert.equal(result.advanceQueue, true);
    assert.equal(result.queueTransitioned, true);
    assert.equal(result.recordState, "failed");
    assert.equal((await readRecord({ queueDir: dir, id: "item-1" })).state, "failed");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("inactivity timeout blocks the item with the observed elapsed inactive time", async () => {
  const clock = fakeClock(1_000_000);
  const lastActivityAt = 1_000_000;
  const { pollSession } = scriptedPoller([
    { status: "working", repairRound: 0, lastActivityAt },
    { status: "working", repairRound: 0, lastActivityAt },
    { status: "working", repairRound: 0, lastActivityAt },
    { status: "completed" },
  ]);
  const result = await watchItem({
    itemId: "item-1",
    pollSession,
    maxRepairRounds: 5,
    inactivityTimeoutMs: 60_000,
    pollIntervalMs: 30_000,
    now: clock.now,
    sleep: clock.sleep,
  });
  assert.equal(result.outcome, "blocked");
  assert.equal(result.advanceQueue, true);
  assert.equal(result.polls, 3);
  assert.equal(result.elapsedInactiveMs, 60_000, ">= inactivityTimeoutMs triggers at the boundary");
  assert.match(result.reason, /inactivity/);
  assert.match(result.reason, /60000/);
});

test("consentRequired stops watching immediately with blocked (S15, never stalls)", async () => {
  const dir = await mktempDir();
  try {
    await workingRecord(dir);
    const clock = fakeClock();
    const { pollSession, calls } = scriptedPoller([
      { status: "working", consentRequired: true, reason: "provider consent prompt" },
      { status: "completed" },
    ]);
    const result = await watchItem({
      itemId: "item-1",
      queueDir: dir,
      pollSession,
      maxRepairRounds: 3,
      inactivityTimeoutMs: 60_000,
      pollIntervalMs: 10,
      now: clock.now,
      sleep: clock.sleep,
    });
    assert.equal(result.outcome, "blocked");
    assert.equal(result.polls, 1);
    assert.equal(calls.length, 1, "no further polls after consentRequired");
    assert.equal(result.reason, "provider consent prompt");
    assert.equal(result.advanceQueue, true);
    assert.equal(result.queueTransitioned, true);
    const onDisk = await readRecord({ queueDir: dir, id: "item-1" });
    assert.equal(onDisk.state, "blocked");
    assert.equal(onDisk.reason, "provider consent prompt");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("consentRequired without a reason still returns the S15 cause", async () => {
  const clock = fakeClock();
  const { pollSession } = scriptedPoller([{ status: "working", consentRequired: true }]);
  const result = await watchItem({
    itemId: "item-1",
    pollSession,
    maxRepairRounds: 3,
    inactivityTimeoutMs: 60_000,
    pollIntervalMs: 10,
    now: clock.now,
    sleep: clock.sleep,
  });
  assert.equal(result.outcome, "blocked");
  assert.match(result.reason, /consent/i);
  assert.match(result.reason, /S15|human/i);
});

test("a session-reported failed status fails the item and transitions the queue record", async () => {
  const dir = await mktempDir();
  try {
    await workingRecord(dir);
    const clock = fakeClock();
    const { pollSession } = scriptedPoller([{ status: "failed", reason: "session crashed" }]);
    const result = await watchItem({
      itemId: "item-1",
      queueDir: dir,
      pollSession,
      maxRepairRounds: 3,
      inactivityTimeoutMs: 60_000,
      pollIntervalMs: 10,
      now: clock.now,
      sleep: clock.sleep,
    });
    assert.equal(result.outcome, "failed");
    assert.equal(result.reason, "session crashed");
    assert.equal(result.advanceQueue, true);
    assert.equal(result.recordState, "failed");
    assert.equal((await readRecord({ queueDir: dir, id: "item-1" })).state, "failed");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("watchItem never throws to stall the queue when the record is missing: the transition error is reported in the outcome", async () => {
  const dir = await mktempDir();
  try {
    const clock = fakeClock();
    const { pollSession } = scriptedPoller([{ status: "working", consentRequired: true }]);
    const result = await watchItem({
      itemId: "ghost",
      queueDir: dir,
      pollSession,
      maxRepairRounds: 3,
      inactivityTimeoutMs: 60_000,
      pollIntervalMs: 10,
      now: clock.now,
      sleep: clock.sleep,
    });
    assert.equal(result.outcome, "blocked");
    assert.equal(result.advanceQueue, true);
    assert.equal(result.queueTransitioned, false);
    assert.match(result.queueTransitionError, /RecordNotFoundError/);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("onExhausted is awaited with the structured outcome; a throwing hook never stalls the queue", async () => {
  const clock = fakeClock();
  const { pollSession } = scriptedPoller([{ status: "repairing", repairRound: 9 }]);
  let hookResult = null;
  const result = await watchItem({
    itemId: "item-1",
    pollSession,
    maxRepairRounds: 2,
    inactivityTimeoutMs: 60_000,
    pollIntervalMs: 10,
    now: clock.now,
    sleep: clock.sleep,
    onExhausted: async (r) => {
      hookResult = r;
    },
  });
  assert.equal(result.outcome, "blocked");
  assert.equal(hookResult, result, "hook receives the same structured outcome object");

  const { pollSession: poll2 } = scriptedPoller([{ status: "repairing", repairRound: 9 }]);
  const result2 = await watchItem({
    itemId: "item-1",
    pollSession: poll2,
    maxRepairRounds: 2,
    inactivityTimeoutMs: 60_000,
    pollIntervalMs: 10,
    now: clock.now,
    sleep: clock.sleep,
    onExhausted: async () => {
      throw new Error("worktree discard failed");
    },
  });
  assert.equal(result2.outcome, "blocked");
  assert.equal(result2.advanceQueue, true);
  assert.match(result2.onExhaustedError, /worktree discard failed/);
});

test("watchItem validates its config with InvalidWatchdogConfigError", async () => {
  const clock = fakeClock();
  const good = {
    itemId: "item-1",
    pollSession: () => ({ status: "working", lastActivityAt: clock.now() }),
    maxRepairRounds: 3,
    inactivityTimeoutMs: 60_000,
    now: clock.now,
    sleep: clock.sleep,
  };
  const badConfigs = [
    [{ ...good, itemId: "" }, "itemId"],
    [{ ...good, itemId: 5 }, "itemId"],
    [{ ...good, pollSession: null }, "pollSession"],
    [{ ...good, pollSession: "poll" }, "pollSession"],
    [{ ...good, maxRepairRounds: 0 }, "maxRepairRounds"],
    [{ ...good, maxRepairRounds: -1 }, "maxRepairRounds"],
    [{ ...good, maxRepairRounds: 2.5 }, "maxRepairRounds"],
    [{ ...good, maxRepairRounds: "3" }, "maxRepairRounds"],
    [{ ...good, inactivityTimeoutMs: 0 }, "inactivityTimeoutMs"],
    [{ ...good, inactivityTimeoutMs: -5 }, "inactivityTimeoutMs"],
    [{ ...good, inactivityTimeoutMs: NaN }, "inactivityTimeoutMs"],
    [{ ...good, inactivityTimeoutMs: "60s" }, "inactivityTimeoutMs"],
    [{ ...good, pollIntervalMs: 0 }, "pollIntervalMs"],
    [{ ...good, now: "clock" }, "now"],
    [{ ...good, sleep: null }, "sleep"],
    [{ ...good, exhaustionOutcome: "done" }, "exhaustionOutcome"],
    [{ ...good, exhaustionOutcome: "completed" }, "exhaustionOutcome"],
    [{ ...good, onExhausted: "cb" }, "onExhausted"],
    [{ ...good, queueDir: "" }, "queueDir"],
  ];
  for (const [config, field] of badConfigs) {
    await assert.rejects(
      () => watchItem(config),
      (err) => {
        assert.ok(err instanceof InvalidWatchdogConfigError, `expected InvalidWatchdogConfigError for ${field}, got ${err?.name}`);
        assert.equal(err.name, "InvalidWatchdogConfigError");
        assert.equal(err.field, field);
        return true;
      },
      `config with bad ${field} must reject`
    );
  }
});

test("watchItem rejects malformed poll snapshots with a TypeError instead of looping forever", async () => {
  const clock = fakeClock();
  const base = { itemId: "item-1", maxRepairRounds: 3, inactivityTimeoutMs: 60_000, pollIntervalMs: 10, now: clock.now, sleep: clock.sleep };
  await assert.rejects(() => watchItem({ ...base, pollSession: () => null }), TypeError);
  await assert.rejects(() => watchItem({ ...base, pollSession: () => ({ status: "exploded" }) }), TypeError);
});

test("maxDurationMs: invalid values throw InvalidWatchdogConfigError before any poll", { timeout: 5000 }, async () => {
  const clock = fakeClock();
  let polls = 0;
  const base = {
    itemId: "item-1",
    pollSession: () => {
      polls += 1;
      assert.ok(polls <= 10, `fail-fast guard: watchItem polled ${polls} times despite invalid maxDurationMs`);
      return { status: "working", lastActivityAt: clock.now() };
    },
    maxRepairRounds: 3,
    inactivityTimeoutMs: 60_000,
    now: clock.now,
    sleep: clock.sleep,
  };
  const badValues = [
    [0, "zero"],
    [-5, "negative"],
    [NaN, "NaN"],
    [Infinity, "Infinity"],
    ["60s", "string"],
  ];
  for (const [value, label] of badValues) {
    await assert.rejects(
      () => watchItem({ ...base, maxDurationMs: value }),
      (err) => {
        assert.ok(err instanceof InvalidWatchdogConfigError, `maxDurationMs ${label} must throw InvalidWatchdogConfigError, got ${err?.name}`);
        assert.equal(err.field, "maxDurationMs");
        return true;
      },
      `maxDurationMs ${label} must reject`
    );
  }
});

test("maxDurationMs: wall-clock cap exhausts the item even when every poll reports fresh activity (S10)", { timeout: 5000 }, async () => {
  const dir = await mktempDir();
  try {
    await workingRecord(dir);
    const clock = fakeClock(1_000_000);
    let polls = 0;
    const pollSession = () => {
      polls += 1;
      assert.ok(polls <= 10, `fail-fast guard: watch loop exceeded 10 polls (polls=${polls}); maxDurationMs cap is not enforced`);
      return { status: "working", repairRound: 1, lastActivityAt: clock.now() }; // always fresh: inactivity can never fire
    };
    const result = await watchItem({
      itemId: "item-1",
      queueDir: dir,
      pollSession,
      maxRepairRounds: 100,
      inactivityTimeoutMs: 3_600_000,
      maxDurationMs: 3_500,
      pollIntervalMs: 1_000,
      now: clock.now,
      sleep: clock.sleep,
    });
    assert.equal(result.outcome, "blocked", "default exhaustionOutcome is blocked");
    assert.equal(result.advanceQueue, true);
    assert.equal(result.queueTransitioned, true);
    assert.equal(result.recordState, "blocked");
    assert.ok(polls >= 3 && polls <= 5, `watching stopped at the cap, polls=${polls}`);
    assert.match(result.reason, /elapsed \d+ ms/);
    assert.match(result.reason, /maxDurationMs 3500/);
    assert.match(result.reason, /elapsed 4000 ms >= maxDurationMs 3500 ms/);
    const onDisk = await readRecord({ queueDir: dir, id: "item-1" });
    assert.equal(onDisk.state, "blocked");
    assert.equal(onDisk.reason, result.reason, "observed cause naming elapsed ms and cap is persisted on the record");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("maxDurationMs: exhaustionOutcome failed marks the item and the queue record as failed at the cap", { timeout: 5000 }, async () => {
  const dir = await mktempDir();
  try {
    await workingRecord(dir);
    const clock = fakeClock();
    let polls = 0;
    const pollSession = () => {
      polls += 1;
      assert.ok(polls <= 10, `fail-fast guard: watch loop exceeded 10 polls (polls=${polls}); maxDurationMs cap is not enforced`);
      return { status: "working", repairRound: 0, lastActivityAt: clock.now() };
    };
    const result = await watchItem({
      itemId: "item-1",
      queueDir: dir,
      pollSession,
      maxRepairRounds: 100,
      inactivityTimeoutMs: 3_600_000,
      maxDurationMs: 2_500,
      pollIntervalMs: 1_000,
      now: clock.now,
      sleep: clock.sleep,
      exhaustionOutcome: "failed",
    });
    assert.equal(result.outcome, "failed");
    assert.equal(result.queueTransitioned, true);
    assert.equal(result.recordState, "failed");
    assert.match(result.reason, /maxDurationMs 2500/);
    assert.equal((await readRecord({ queueDir: dir, id: "item-1" })).state, "failed");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("maxDurationMs not reached: the item completes normally", async () => {
  const clock = fakeClock();
  const { pollSession } = scriptedPoller([
    { status: "working", lastActivityAt: clock.now() },
    { status: "completed", reason: "done in time" },
  ]);
  const result = await watchItem({
    itemId: "item-1",
    pollSession,
    maxRepairRounds: 3,
    inactivityTimeoutMs: 60_000,
    maxDurationMs: 60_000,
    pollIntervalMs: 10,
    now: clock.now,
    sleep: clock.sleep,
  });
  assert.equal(result.outcome, "completed");
  assert.equal(result.reason, "done in time");
  assert.equal(result.polls, 2);
});

test("without maxDurationMs there is no wall-clock cap: a fresh-activity item completes even after a long wall clock (S10 backwards compatibility)", async () => {
  const clock = fakeClock();
  const { pollSession } = scriptedPoller([
    { status: "working", lastActivityAt: clock.now() },
    { status: "working", lastActivityAt: clock.now() },
    { status: "completed" },
  ]);
  const result = await watchItem({
    itemId: "item-1",
    pollSession,
    maxRepairRounds: 3,
    inactivityTimeoutMs: 24 * 3_600_000,
    pollIntervalMs: 3_600_000,
    now: clock.now,
    sleep: clock.sleep,
  });
  assert.equal(result.outcome, "completed");
  assert.equal(result.polls, 3);
});
