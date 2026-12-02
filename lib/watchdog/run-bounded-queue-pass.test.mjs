import test from "node:test";
import assert from "node:assert/strict";
import { runBoundedQueuePass } from "./run-bounded-queue-pass.mjs";
import { watchItem } from "./watch-item.mjs";

function fakeClock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  };
}

test("a blocked item never stalls the pass: item 2 still runs to completion (S10)", async () => {
  const clock = fakeClock();
  const order = [];
  const items = [{ id: "a" }, { id: "b" }];
  const runItem = async (item) => {
    order.push(item.id);
    if (item.id === "a") {
      // lastActivityAt 0 with now() = 1_000_000: inactivity timeout fires on the first poll.
      return watchItem({
        itemId: "a",
        pollSession: () => ({ status: "working", repairRound: 0, lastActivityAt: 0 }),
        maxRepairRounds: 1,
        inactivityTimeoutMs: 1_000,
        pollIntervalMs: 500,
        now: clock.now,
        sleep: clock.sleep,
      });
    }
    return watchItem({
      itemId: "b",
      pollSession: () => ({ status: "completed", reason: "done" }),
      maxRepairRounds: 1,
      inactivityTimeoutMs: 1_000,
      pollIntervalMs: 500,
      now: clock.now,
      sleep: clock.sleep,
    });
  };
  const pass = await runBoundedQueuePass({ items, runItem });
  assert.deepEqual(order, ["a", "b"], "item b runs even though item a became blocked");
  assert.equal(pass.stalled, false);
  assert.equal(pass.results.length, 2);
  assert.equal(pass.results[0].item.id, "a");
  assert.equal(pass.results[0].outcome, "blocked");
  assert.equal(pass.results[0].advanceQueue, true);
  assert.equal(pass.results[1].item.id, "b");
  assert.equal(pass.results[1].outcome, "completed");
  assert.ok(pass.results.every((r) => r.advanceQueue === true));
});

test("even an unexpected throw from runItem is captured as failed and the pass continues", async () => {
  const order = [];
  const pass = await runBoundedQueuePass({
    items: [{ id: "a" }, { id: "b" }],
    runItem: async (item) => {
      order.push(item.id);
      if (item.id === "a") throw new Error("runner bug");
      return { itemId: "b", outcome: "completed", advanceQueue: true };
    },
  });
  assert.deepEqual(order, ["a", "b"]);
  assert.equal(pass.results[0].outcome, "failed");
  assert.equal(pass.results[0].thrown, true);
  assert.match(pass.results[0].reason, /runner bug/);
  assert.equal(pass.results[0].advanceQueue, true);
  assert.equal(pass.results[1].outcome, "completed");
  assert.equal(pass.stalled, false);
});

test("runBoundedQueuePass validates its arguments", async () => {
  await assert.rejects(() => runBoundedQueuePass({ items: "x", runItem: async () => ({}) }), TypeError);
  await assert.rejects(() => runBoundedQueuePass({ items: [], runItem: null }), TypeError);
  const empty = await runBoundedQueuePass({ items: [], runItem: async () => ({}) });
  assert.deepEqual(empty, { results: [], stalled: false });
});
