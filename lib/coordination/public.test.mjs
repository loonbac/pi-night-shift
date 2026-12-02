import test from "node:test";
import assert from "node:assert/strict";
import * as coordination from "./public.mjs";
import { sendBotMessage } from "./send-bot-message.mjs";
import { consultBot } from "./consult-bot.mjs";
import { assertOddNativeTopology } from "./assert-odd-native-topology.mjs";
import { ORCHESTRATOR_TRANSPORT_TOOLS } from "./orchestrator-transport-tools.mjs";

test("public.mjs exposes the lib/coordination API for T7 (S14, S22)", () => {
  assert.equal(coordination.sendBotMessage, sendBotMessage);
  assert.equal(coordination.consultBot, consultBot);
  assert.equal(coordination.assertOddNativeTopology, assertOddNativeTopology);
  assert.equal(coordination.ORCHESTRATOR_TRANSPORT_TOOLS, ORCHESTRATOR_TRANSPORT_TOOLS);
  const expected = [
    "ORCHESTRATOR_TRANSPORT_TOOLS",
    "sendBotMessage",
    "consultBot",
    "assertOddNativeTopology",
    "UnsupportedTransportError",
    "AmbiguousPeerError",
    "InvalidBotMessageError",
    "ParallelProcessViolationError",
  ];
  for (const name of expected) {
    assert.ok(coordination[name] !== undefined, `public.mjs must export ${name}`);
  }
});
