import test from "node:test";
import assert from "node:assert/strict";
import { inspectHumanGate } from "./inspect-human-gate.mjs";

test("provider consent prompts are detected (S15)", () => {
  for (const input of [
    "consentBinding required for this tool",
    { type: "consentBinding", tool: "bash" },
    "please answer-consent to continue",
    "provider consent is needed before running",
    "Provider Consent dialog",
  ]) {
    const gate = inspectHumanGate(input);
    assert.ok(gate !== null, `expected gate for ${JSON.stringify(input)}`);
    assert.equal(gate.gateKind, "provider-consent");
    assert.equal(typeof gate.detail, "string");
    assert.ok(gate.detail.length > 0);
  }
});

test("maintenance authorizations are detected (S15)", () => {
  for (const input of [
    "maintenance authorization required",
    { kind: "maintenance-authorization" },
    "reclaim the idle session?",
    "reset the worktree now?",
  ]) {
    const gate = inspectHumanGate(input);
    assert.ok(gate !== null, `expected gate for ${JSON.stringify(input)}`);
    assert.equal(gate.gateKind, "maintenance-authorization");
  }
});

test("opaque-token decisions are detected (S15)", () => {
  for (const input of [
    { allowCustomResponse: false },
    '{"allowCustomResponse": false, "token": "opaque"}',
    "opaque token decision required",
    "this is an opaque-token prompt",
  ]) {
    const gate = inspectHumanGate(input);
    assert.ok(gate !== null, `expected gate for ${JSON.stringify(input)}`);
    assert.equal(gate.gateKind, "opaque-token");
  }
});

test("benign prompts and events yield null (no gate)", () => {
  for (const input of [
    "run the tests please",
    { type: "tool_result", output: "ok" },
    { message: "all checks green" },
    "",
    null,
    undefined,
    {},
    42,
  ]) {
    assert.equal(inspectHumanGate(input), null, `expected null for ${JSON.stringify(input)}`);
  }
});
