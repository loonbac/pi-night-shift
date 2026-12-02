import { formatDecisionLogEntry } from "./format-decision-log-entry.mjs";
import { InvalidDecisionEntryError } from "./invalid-decision-entry-error.mjs";

const LOG_HEADING = /^## Log\s*$/;
const SECTION_HEADING = /^## /;

// Appends one decision entry at the end of the `## Log` section of an ODD
// feature document, creating the section when missing. `## Specs`, `## Tasks`
// and every other section are preserved byte-for-byte; only trailing blank
// lines inside `## Log` itself are normalized. Pure: the input string is
// never mutated, and an invalid entry throws InvalidDecisionEntryError before
// anything is appended.
export function appendDecisionToFeatureDoc(markdown, entry) {
  if (typeof markdown !== "string") {
    throw new InvalidDecisionEntryError("feature document markdown must be a string", { field: "markdown" });
  }
  const block = formatDecisionLogEntry(entry);
  const lines = markdown.split("\n");
  const logIndex = lines.findIndex((line) => LOG_HEADING.test(line));
  if (logIndex === -1) {
    const base = markdown.length === 0 ? "" : markdown.endsWith("\n") ? markdown : `${markdown}\n`;
    return `${base}\n## Log\n\n${block}\n`;
  }
  let end = lines.length;
  for (let i = logIndex + 1; i < lines.length; i++) {
    if (SECTION_HEADING.test(lines[i])) {
      end = i;
      break;
    }
  }
  const head = lines.slice(0, logIndex + 1);
  const logBody = lines.slice(logIndex + 1, end);
  const tail = lines.slice(end);
  while (logBody.length > 0 && logBody[logBody.length - 1].trim() === "") {
    logBody.pop();
  }
  logBody.push("", block, "");
  return [...head, ...logBody, ...tail].join("\n");
}
