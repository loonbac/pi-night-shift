import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
  truncateHead,
  truncateLine,
  truncateTail,
} from "./truncate.mjs";
import { applyHeadTruncation } from "./truncated-output.mjs";

test("documented limits: 50KB and 2000 lines", () => {
  assert.equal(DEFAULT_MAX_BYTES, 50 * 1024);
  assert.equal(DEFAULT_MAX_LINES, 2000);
});

test("formatSize renders bytes, KB and MB", () => {
  assert.equal(formatSize(0), "0B");
  assert.equal(formatSize(512), "512B");
  assert.equal(formatSize(1024), "1.0KB");
  assert.equal(formatSize(50 * 1024), "50.0KB");
  assert.equal(formatSize(3 * 1024 * 1024), "3.0MB");
});

test("truncateHead under both limits returns the content untouched", () => {
  const text = "alpha\nbeta\ngamma";
  const r = truncateHead(text);
  assert.equal(r.truncated, false);
  assert.equal(r.truncatedBy, null);
  assert.equal(r.content, text);
  assert.equal(r.totalLines, 3);
  assert.equal(r.outputLines, 3);
  assert.equal(r.totalBytes, Buffer.byteLength(text, "utf8"));
  assert.equal(r.outputBytes, r.totalBytes);
  assert.equal(r.lastLinePartial, false);
  assert.equal(r.firstLineExceedsLimit, false);
  assert.equal(r.maxLines, DEFAULT_MAX_LINES);
  assert.equal(r.maxBytes, DEFAULT_MAX_BYTES);
});

test("truncateHead past the line limit drops whole lines past maxLines", () => {
  const text = ["l1", "l2", "l3", "l4", "l5"].join("\n");
  const r = truncateHead(text, { maxLines: 2, maxBytes: 1024 });
  assert.equal(r.truncated, true);
  assert.equal(r.truncatedBy, "lines");
  assert.equal(r.content, "l1\nl2");
  assert.equal(r.totalLines, 5);
  assert.equal(r.outputLines, 2);
  assert.equal(r.content.includes("l3"), false, "content past the limit must be dropped");
});

test("truncateHead past the byte limit drops lines that no longer fit, never partial lines", () => {
  // 10 lines of 10 bytes each = 100 bytes total; maxBytes 45 keeps 4 lines (40 bytes + 3 newlines)
  const text = Array.from({ length: 10 }, (_, i) => `line-${String(i).padStart(4, "0")}`).join("\n"); // 9 bytes per line
  const r = truncateHead(text, { maxLines: 2000, maxBytes: 45 });
  assert.equal(r.truncated, true);
  assert.equal(r.truncatedBy, "bytes");
  assert.ok(r.outputBytes <= 45, `output must fit the byte budget, got ${r.outputBytes}`);
  assert.ok(r.content.split("\n").every((l) => l.length === 9), "no partial lines in head truncation");
  assert.ok(r.outputLines < r.totalLines);
});

test("truncateHead with a first line bigger than maxBytes returns empty content and flags it", () => {
  const r = truncateHead("x".repeat(100), { maxLines: 10, maxBytes: 10 });
  assert.equal(r.truncated, true);
  assert.equal(r.content, "");
  assert.equal(r.firstLineExceedsLimit, true);
  assert.equal(r.outputLines, 0);
});

test("truncateTail keeps the last lines past the limit", () => {
  const text = ["l1", "l2", "l3", "l4"].join("\n");
  const r = truncateTail(text, { maxLines: 2, maxBytes: 1024 });
  assert.equal(r.truncated, true);
  assert.equal(r.content, "l3\nl4");
  assert.equal(r.totalLines, 4);
  assert.equal(r.outputLines, 2);
});

test("truncateLine truncates a single long line with a [truncated] suffix", () => {
  const short = truncateLine("abc", 10);
  assert.deepEqual(short, { text: "abc", wasTruncated: false });
  const long = truncateLine("a".repeat(30), 5);
  assert.equal(long.wasTruncated, true);
  assert.match(long.text, /\[truncated\]$/);
  assert.ok(long.text.length < 30);
});

test("applyHeadTruncation under the limit returns the text unchanged and writes no file", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-trunc-under-"));
  try {
    const r = await applyHeadTruncation("small output", { outputDir: root, filePrefix: "t" });
    assert.equal(r.text, "small output");
    assert.equal(r.truncation.truncated, false);
    assert.equal(r.fullOutputPath, null);
    assert.deepEqual(await fs.readdir(root), [], "no full-output file must be written when not truncated");
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test("applyHeadTruncation past the limit drops content, reports it, and writes the full output to a named file", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "night-shift-trunc-over-"));
  try {
    const lines = Array.from({ length: 100 }, (_, i) => `row-${i}-` + "x".repeat(20));
    const full = lines.join("\n");
    const r = await applyHeadTruncation(full, { maxLines: 10, maxBytes: 400, outputDir: root, filePrefix: "night_shift_list" });
    assert.equal(r.truncation.truncated, true);
    assert.ok(r.text.length < full.length, "text must be truncated");
    assert.ok(!r.text.includes("row-99"), "content past the limit must be dropped from the text");
    assert.match(r.text, /\[Output truncated: 10 of 100 lines/);
    assert.match(r.text, /Full output saved to: (.+)\]/);
    assert.equal(typeof r.fullOutputPath, "string");
    assert.ok(r.fullOutputPath.startsWith(root), "the full-output file lives in the given output dir");
    const written = await fs.readFile(r.fullOutputPath, "utf8");
    assert.equal(written, full, "the file must carry the complete untruncated output");
    assert.match(r.text, new RegExp(`Full output saved to: ${r.fullOutputPath.replace(/[/.]/g, "\\$&")}\\]`));
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});
