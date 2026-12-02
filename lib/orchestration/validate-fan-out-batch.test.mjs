import test from "node:test";
import assert from "node:assert/strict";
import { validateFanOutBatch } from "./validate-fan-out-batch.mjs";
import { FanOutConflictError } from "./fan-out-conflict-error.mjs";

function brief(overrides = {}) {
  return {
    worktreePath: "/tmp/wt-1",
    allowedEditSurfaces: ["lib/queue/**"],
    ...overrides,
  };
}

test("accepts a disjoint, bounded batch and freezes the copy", () => {
  const briefs = [
    brief({ worktreePath: "/tmp/wt-1", allowedEditSurfaces: ["lib/queue/**"] }),
    brief({ worktreePath: "/tmp/wt-2", allowedEditSurfaces: ["lib/session/**"] }),
  ];
  const out = validateFanOutBatch(briefs);
  assert.equal(out.length, 2);
  assert.ok(Object.isFrozen(out));
});

test("rejects an empty batch", () => {
  assert.throws(() => validateFanOutBatch([]), FanOutConflictError);
});

test("rejects fan-out exceeding maxConcurrency", () => {
  const briefs = [1, 2, 3, 4, 5].map((n) => brief({ worktreePath: `/tmp/wt-${n}`, allowedEditSurfaces: [`lib/m${n}/**`] }));
  assert.throws(
    () => validateFanOutBatch(briefs, { maxConcurrency: 4 }),
    (err) => err instanceof FanOutConflictError && /maxConcurrency=4/.test(err.message)
  );
});

test("honors a lower maxConcurrency", () => {
  const briefs = Array.from({ length: 3 }, (_, n) => brief({ worktreePath: `/tmp/wt-${n}`, allowedEditSurfaces: [`lib/m${n}/**`] }));
  assert.throws(() => validateFanOutBatch(briefs, { maxConcurrency: 2 }), FanOutConflictError);
});

test("rejects duplicate worktreePath across workers", () => {
  const briefs = [
    brief({ worktreePath: "/tmp/shared", allowedEditSurfaces: ["lib/a/**"] }),
    brief({ worktreePath: "/tmp/shared", allowedEditSurfaces: ["lib/b/**"] }),
  ];
  assert.throws(
    () => validateFanOutBatch(briefs),
    (err) => err instanceof FanOutConflictError && /worktreePath/.test(err.message)
  );
});

test("rejects exact edit-surface collisions", () => {
  const briefs = [
    brief({ worktreePath: "/tmp/wt-1", allowedEditSurfaces: ["lib/x"] }),
    brief({ worktreePath: "/tmp/wt-2", allowedEditSurfaces: ["lib/x"] }),
  ];
  assert.throws(
    () => validateFanOutBatch(briefs),
    (err) => err instanceof FanOutConflictError && /lib\/x/.test(err.message)
  );
});

test("rejects prefix overlaps across surfaces", () => {
  const briefs = [
    brief({ worktreePath: "/tmp/wt-1", allowedEditSurfaces: ["lib/queue"] }),
    brief({ worktreePath: "/tmp/wt-2", allowedEditSurfaces: ["lib/queue/claim.mjs"] }),
  ];
  assert.throws(
    () => validateFanOutBatch(briefs),
    (err) => err instanceof FanOutConflictError && /overlaps/.test(err.message)
  );
});

test("rejects glob overlaps like lib/queue/** vs lib/queue/claim.mjs", () => {
  const briefs = [
    brief({ worktreePath: "/tmp/wt-1", allowedEditSurfaces: ["lib/queue/**"] }),
    brief({ worktreePath: "/tmp/wt-2", allowedEditSurfaces: ["lib/queue/claim.mjs"] }),
  ];
  assert.throws(
    () => validateFanOutBatch(briefs),
    (err) => err instanceof FanOutConflictError && /lib\/queue\/claim\.mjs/.test(err.message)
  );
});

test("accepts disjoint surfaces that share a top-level directory", () => {
  const briefs = [
    brief({ worktreePath: "/tmp/wt-1", allowedEditSurfaces: ["lib/queue/**"] }),
    brief({ worktreePath: "/tmp/wt-2", allowedEditSurfaces: ["lib/session/**"] }),
  ];
  assert.doesNotThrow(() => validateFanOutBatch(briefs));
});
