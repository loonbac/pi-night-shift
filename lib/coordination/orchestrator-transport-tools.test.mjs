import test from "node:test";
import assert from "node:assert/strict";
import { ORCHESTRATOR_TRANSPORT_TOOLS } from "./orchestrator-transport-tools.mjs";

test("ORCHESTRATOR_TRANSPORT_TOOLS is the frozen orchestrator tool set", () => {
  assert.ok(Object.isFrozen(ORCHESTRATOR_TRANSPORT_TOOLS));
  assert.deepEqual([...ORCHESTRATOR_TRANSPORT_TOOLS], [
    "orchestrator_list",
    "orchestrator_consult",
    "orchestrator_send_message",
  ]);
});
