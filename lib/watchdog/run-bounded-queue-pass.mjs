/**
 * S10: runs every item through `runItem` sequentially. A blocked, failed or
 * exhausted item never stalls the pass — the next item runs immediately, and
 * even an unexpected throw from `runItem` is captured as a `failed` outcome
 * with `advanceQueue: true` so the queue keeps advancing. Returns
 * `{ results, stalled: false }`, one entry per item in run order.
 */
export async function runBoundedQueuePass({ items, runItem }) {
  if (!Array.isArray(items)) {
    throw new TypeError(`runBoundedQueuePass requires items to be an array, got ${JSON.stringify(items)}`);
  }
  if (typeof runItem !== "function") {
    throw new TypeError(`runBoundedQueuePass requires runItem to be a function, got ${JSON.stringify(runItem)}`);
  }
  const results = [];
  for (const [index, item] of items.entries()) {
    try {
      const outcome = await runItem(item, index);
      const entry = { item, ...(outcome !== null && typeof outcome === "object" ? outcome : {}) };
      if (entry.advanceQueue === undefined) entry.advanceQueue = true;
      results.push(entry);
    } catch (err) {
      results.push({
        item,
        outcome: "failed",
        reason: `runItem threw: ${err?.message ?? err}`,
        advanceQueue: true,
        thrown: true,
      });
    }
  }
  return { results, stalled: false };
}
