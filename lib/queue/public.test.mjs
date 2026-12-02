import test from "node:test";
import assert from "node:assert/strict";
import * as queue from "./public.mjs";
import { claimRecord } from "./claim-record.mjs";
import { transitionRecord } from "./transition-record.mjs";

test("public.mjs exposes the AGENTS.md section 0 API: claim and transition aliases", () => {
  assert.equal(queue.claim, claimRecord);
  assert.equal(queue.transition, transitionRecord);
  assert.ok(Array.isArray(queue.WORK_ITEM_STATES));
  const expected = [
    "WORK_ITEM_STATES",
    "createRecord",
    "readRecord",
    "listRecords",
    "claimRecord",
    "advanceRecord",
    "transitionRecord",
    "validateRecord",
    "InvalidRecordError",
    "IllegalTransitionError",
    "RecordAlreadyClaimedError",
    "RecordAlreadyExistsError",
    "RecordLockedError",
    "RecordNotFoundError",
  ];
  for (const name of expected) {
    assert.ok(queue[name] !== undefined, `public.mjs must export ${name}`);
  }
});
