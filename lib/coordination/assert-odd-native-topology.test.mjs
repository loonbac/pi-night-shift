import test from "node:test";
import assert from "node:assert/strict";
import { assertOddNativeTopology } from "./assert-odd-native-topology.mjs";
import { ParallelProcessViolationError } from "./parallel-process-violation-error.mjs";

const VALID = {
  featureDocPath: "odd/tasks/night-shift.md",
  writerRole: "gentle-ai-worker",
  verifierRole: "gentle-ai-verify",
  delegationTool: "subagent_run",
};

test("valid Gentle AI/ODD topology passes, with or without empty extra lists", () => {
  assert.equal(assertOddNativeTopology(VALID), true);
  assert.equal(assertOddNativeTopology({ ...VALID, extraLedgers: [], customVerifiers: [] }), true);
  assert.equal(assertOddNativeTopology({ ...VALID, extraLedgers: undefined, customVerifiers: null }), true);
});

test("non-canonical feature doc paths are rejected", () => {
  for (const featureDocPath of [
    "tasks/night-shift.md",
    "odd/tasks/../secrets.md",
    "lib/coordination/ledger.json",
    "odd/tasks/.md",
    "odd/night-shift.md",
    "",
    42,
    undefined,
  ]) {
    assert.throws(
      () => assertOddNativeTopology({ ...VALID, featureDocPath }),
      (err) => {
        assert.ok(err instanceof ParallelProcessViolationError);
        assert.equal(err.name, "ParallelProcessViolationError");
        assert.ok(err.violations.some((v) => v.includes("featureDocPath")));
        return true;
      }
    );
  }
});

test("wrong delegation tool, writer role or verifier role are each rejected", () => {
  for (const [key, value] of [
    ["delegationTool", "subagent_spawn"],
    ["writerRole", "inline"],
    ["verifierRole", "self-review"],
  ]) {
    assert.throws(
      () => assertOddNativeTopology({ ...VALID, [key]: value }),
      (err) => {
        assert.ok(err instanceof ParallelProcessViolationError);
        assert.ok(err.violations.some((v) => v.includes(key)));
        return true;
      }
    );
  }
});

test("parallel ledgers / parallel task record formats are rejected", () => {
  assert.throws(
    () => assertOddNativeTopology({ ...VALID, extraLedgers: ["queue/ledger.jsonl"] }),
    (err) => {
      assert.ok(err instanceof ParallelProcessViolationError);
      assert.ok(err.violations.some((v) => v.includes("extraLedgers") && v.includes("ledger.jsonl")));
      return true;
    }
  );
});

test("parallel custom verifiers are rejected", () => {
  assert.throws(
    () => assertOddNativeTopology({ ...VALID, customVerifiers: ["my-verifier"] }),
    (err) => {
      assert.ok(err instanceof ParallelProcessViolationError);
      assert.ok(err.violations.some((v) => v.includes("customVerifiers") && v.includes("my-verifier")));
      return true;
    }
  );
});

test("every violation is listed at once in a single ParallelProcessViolationError", () => {
  assert.throws(
    () => assertOddNativeTopology({
      featureDocPath: "state.json",
      writerRole: "inline",
      verifierRole: "self-review",
      delegationTool: "fork",
      extraLedgers: ["a.jsonl", "b.jsonl"],
      customVerifiers: ["v1"],
    }),
    (err) => {
      assert.ok(err instanceof ParallelProcessViolationError);
      assert.equal(err.violations.length, 6);
      assert.match(err.message, /1\./);
      assert.match(err.message, /6\./);
      return true;
    }
  );
});
