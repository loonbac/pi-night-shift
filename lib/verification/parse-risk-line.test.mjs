import test from "node:test";
import assert from "node:assert/strict";
import { parseRiskLine } from "./parse-risk-line.mjs";

test("parseRiskLine accepts Risk: none", () => {
  assert.deepEqual(parseRiskLine("Risk: none"), {
    valid: true,
    isHighRisk: false,
    item: null,
    reason: null,
    raw: "Risk: none",
  });
});

test("parseRiskLine accepts Risk: item 4 (concurrency)", () => {
  assert.deepEqual(parseRiskLine("Risk: item 4 (concurrency)"), {
    valid: true,
    isHighRisk: true,
    item: 4,
    reason: "concurrency",
    raw: "Risk: item 4 (concurrency)",
  });
});

test("parseRiskLine finds the Risk line in a multi-line commit message", () => {
  const msg = "feat: add gate\n\nRisk: item 2 (deploy)\nRefs: #12";
  const parsed = parseRiskLine(msg);
  assert.equal(parsed.valid, true);
  assert.equal(parsed.isHighRisk, true);
  assert.equal(parsed.item, 2);
  assert.equal(parsed.reason, "deploy");
});

test("parseRiskLine rejects a missing Risk line", () => {
  const parsed = parseRiskLine("feat: add gate\n\nNo risk here");
  assert.equal(parsed.valid, false);
  assert.equal(parsed.isHighRisk, false);
  assert.equal(parsed.item, null);
  assert.equal(parsed.raw, null);
  assert.equal(typeof parsed.reason, "string");
});

test("parseRiskLine rejects an item outside 1..6", () => {
  const parsed = parseRiskLine("Risk: item 7 (bad)");
  assert.equal(parsed.valid, false);
  assert.equal(parsed.isHighRisk, false);
  assert.equal(parsed.item, null);
  assert.equal(parsed.raw, null);
});

test("parseRiskLine rejects a high-risk item without a reason", () => {
  const parsed = parseRiskLine("Risk: item 4");
  assert.equal(parsed.valid, false);
  assert.equal(parsed.isHighRisk, false);
  assert.equal(parsed.item, null);
});

test("parseRiskLine rejects an unrecognized Risk line", () => {
  assert.equal(parseRiskLine("Risk: maybe").valid, false);
});
