import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES, formatSize, truncateHead } from "./truncate.mjs";

// The documented Pi pattern (docs/extensions.md, "Output Truncation"):
// truncate with truncateHead(output, { maxLines, maxBytes }) and, when
// truncated, write the full output to a file and tell the reader where it is.
// Returns the text to put in the tool result plus the truncation record and
// the full-output path (null when nothing was truncated).
export async function applyHeadTruncation(fullOutput, options = {}) {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const truncation = truncateHead(fullOutput, { maxLines, maxBytes });
  if (!truncation.truncated) {
    return { text: fullOutput, truncation, fullOutputPath: null };
  }

  const outputDir = options.outputDir ?? os.tmpdir();
  const filePrefix = options.filePrefix ?? "night-shift-output";
  await fs.mkdir(outputDir, { recursive: true });
  const fullOutputPath = path.join(
    outputDir,
    `${filePrefix}-${Date.now()}-${process.pid}-${Math.random().toString(36).slice(2, 8)}.txt`
  );
  await fs.writeFile(fullOutputPath, fullOutput, "utf8");

  let text = truncation.content;
  text += `\n\n[Output truncated: ${truncation.outputLines} of ${truncation.totalLines} lines`;
  text += ` (${formatSize(truncation.outputBytes)} of ${formatSize(truncation.totalBytes)}).`;
  text += ` Full output saved to: ${fullOutputPath}]`;
  return { text, truncation, fullOutputPath };
}
