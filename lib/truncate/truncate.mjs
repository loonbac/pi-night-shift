// Local implementation of the Pi truncation contract
// (docs/extensions.md, "Output Truncation"; dist/core/tools/truncate.d.ts).
// `@earendil-works/pi-coding-agent` is a Pi-loader virtual module, not an
// installed package: importing it here makes `node --test` die with
// ERR_MODULE_NOT_FOUND, so the helpers cannot be reached from this repo's
// test environment. This module mirrors the documented limits (50KB / 2000
// lines) and the TruncationResult return fields exactly; do not invent a
// different contract.

export const DEFAULT_MAX_LINES = 2000;
export const DEFAULT_MAX_BYTES = 50 * 1024; // 50KB
export const GREP_MAX_LINE_LENGTH = 500;

function splitLinesForCounting(content) {
  if (content.length === 0) return [];
  const lines = content.split("\n");
  if (content.endsWith("\n")) lines.pop();
  return lines;
}

function isBlankLine(line) {
  return line.trim().length === 0;
}

// Human-readable size, e.g. "50KB", "1.5MB" (same rendering as Pi's formatSize).
export function formatSize(bytes) {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function baseResult(content, maxLines, maxBytes, totalLines, totalBytes) {
  return {
    content,
    truncated: false,
    truncatedBy: null,
    totalLines,
    totalBytes,
    outputLines: totalLines,
    outputBytes: totalBytes,
    lastLinePartial: false,
    firstLineExceedsLimit: false,
    maxLines,
    maxBytes,
  };
}

// Keep the first maxLines/maxBytes. Never returns partial lines; if the first
// line alone exceeds the byte limit, returns empty content with
// firstLineExceedsLimit = true.
export function truncateHead(content, options = {}) {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const totalBytes = Buffer.byteLength(content, "utf-8");
  const lines = splitLinesForCounting(content);
  const totalLines = lines.length;
  if (totalLines <= maxLines && totalBytes <= maxBytes) {
    return baseResult(content, maxLines, maxBytes, totalLines, totalBytes);
  }
  const firstLineBytes = Buffer.byteLength(lines[0], "utf-8");
  if (firstLineBytes > maxBytes) {
    return {
      content: "",
      truncated: true,
      truncatedBy: "bytes",
      totalLines,
      totalBytes,
      outputLines: 0,
      outputBytes: 0,
      lastLinePartial: false,
      firstLineExceedsLimit: true,
      maxLines,
      maxBytes,
    };
  }
  const kept = [];
  let outputBytesCount = 0;
  let truncatedBy = "lines";
  for (let i = 0; i < lines.length && i < maxLines; i++) {
    const line = lines[i];
    const lineBytes = Buffer.byteLength(line, "utf-8") + (i > 0 ? 1 : 0); // +1 for the newline
    if (outputBytesCount + lineBytes > maxBytes) {
      truncatedBy = "bytes";
      break;
    }
    kept.push(line);
    outputBytesCount += lineBytes;
  }
  if (kept.length >= maxLines && outputBytesCount <= maxBytes) truncatedBy = "lines";
  const outputContent = kept.join("\n");
  return {
    content: outputContent,
    truncated: true,
    truncatedBy,
    totalLines,
    totalBytes,
    outputLines: kept.length,
    outputBytes: Buffer.byteLength(outputContent, "utf-8"),
    lastLinePartial: false,
    firstLineExceedsLimit: false,
    maxLines,
    maxBytes,
  };
}

function truncateStringToBytesFromEnd(str, maxBytes) {
  const buf = Buffer.from(str, "utf-8");
  if (buf.length <= maxBytes) return str;
  let start = buf.length - maxBytes;
  while (start < buf.length && (buf[start] & 0xc0) === 0x80) start++;
  return buf.slice(start).toString("utf-8");
}

// Keep the last maxLines/maxBytes. May return a partial first line when the
// last line of the original exceeds the byte limit.
export function truncateTail(content, options = {}) {
  const maxLines = options.maxLines ?? DEFAULT_MAX_LINES;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const totalBytes = Buffer.byteLength(content, "utf-8");
  const lines = splitLinesForCounting(content);
  const totalLines = lines.length;
  if (totalLines <= maxLines && totalBytes <= maxBytes) {
    return baseResult(content, maxLines, maxBytes, totalLines, totalBytes);
  }
  const kept = [];
  let outputBytesCount = 0;
  let truncatedBy = "lines";
  let lastLinePartial = false;
  for (let i = lines.length - 1; i >= 0 && kept.length < maxLines; i--) {
    const line = lines[i];
    const lineBytes = Buffer.byteLength(line, "utf-8") + (kept.length > 0 ? 1 : 0);
    if (outputBytesCount + lineBytes > maxBytes) {
      truncatedBy = "bytes";
      const remainingBytes = maxBytes - outputBytesCount - (kept.length > 0 ? 1 : 0);
      if (kept.length === 0 || (!isBlankLine(line) && kept.every(isBlankLine) && remainingBytes > 0)) {
        const partial = truncateStringToBytesFromEnd(line, remainingBytes);
        kept.unshift(partial);
        outputBytesCount += lineBytes - Buffer.byteLength(line, "utf-8") + Buffer.byteLength(partial, "utf-8");
        lastLinePartial = true;
      }
      break;
    }
    kept.unshift(line);
    outputBytesCount += lineBytes;
  }
  if (kept.length >= maxLines && outputBytesCount <= maxBytes) truncatedBy = "lines";
  const outputContent = kept.join("\n");
  return {
    content: outputContent,
    truncated: true,
    truncatedBy,
    totalLines,
    totalBytes,
    outputLines: kept.length,
    outputBytes: Buffer.byteLength(outputContent, "utf-8"),
    lastLinePartial,
    firstLineExceedsLimit: false,
    maxLines,
    maxBytes,
  };
}

// Truncate a single line to maxChars, adding a "... [truncated]" suffix.
export function truncateLine(line, maxChars = GREP_MAX_LINE_LENGTH) {
  if (line.length <= maxChars) return { text: line, wasTruncated: false };
  return { text: `${sliceHead(line, maxChars)}... [truncated]`, wasTruncated: true };
}

function sliceHead(text, maxUnits) {
  if (text.length <= maxUnits) return text;
  let end = maxUnits;
  // Do not split a surrogate pair.
  const code = text.charCodeAt(end - 1);
  if (code >= 0xd800 && code <= 0xdbff) end -= 1;
  return text.slice(0, end);
}
