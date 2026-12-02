import { InvalidDecisionEntryError } from "./invalid-decision-entry-error.mjs";
import { validateDecisionEntry } from "./internal/validate-decision-entry.mjs";

const ENTRY_HEADING = /^### Decision ([A-Za-z0-9][A-Za-z0-9._-]*)\s*$/;
const SECTION_HEADING = /^## /;
const LOG_HEADING = /^## Log\s*$/;
const FIELD_LINE = /^- ([A-Za-z]+): ?(.*)$/;
const ALTERNATIVE_LINE = /^ {2}- (.*)$/;

// Returns the body of the `## Log` section, or the whole markdown when the
// document has no `## Log` heading yet (so parse(format(entry)) round-trips).
function extractLogBody(markdown) {
  const lines = markdown.split("\n");
  const start = lines.findIndex((line) => LOG_HEADING.test(line));
  if (start === -1) return markdown;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (SECTION_HEADING.test(lines[i])) {
      end = i;
      break;
    }
  }
  return lines.slice(start + 1, end).join("\n");
}

// Parses every `### Decision <id>` block inside the `## Log` section of an ODD
// feature document. Other Log prose (user quotes, notes) is ignored. Malformed
// entry blocks throw InvalidDecisionEntryError.
export function parseDecisionLogEntries(markdown) {
  if (typeof markdown !== "string") {
    throw new InvalidDecisionEntryError("markdown must be a string", { field: "markdown" });
  }
  const lines = extractLogBody(markdown).split("\n");
  const entries = [];
  let i = 0;
  while (i < lines.length) {
    const heading = ENTRY_HEADING.exec(lines[i]);
    if (!heading) {
      i++;
      continue;
    }
    const id = heading[1];
    i++;
    const fields = {};
    const alternatives = [];
    let collectingAlternatives = false;
    while (i < lines.length && !ENTRY_HEADING.test(lines[i]) && !SECTION_HEADING.test(lines[i])) {
      const line = lines[i];
      const alternative = ALTERNATIVE_LINE.exec(line);
      if (alternative && collectingAlternatives) {
        alternatives.push(alternative[1]);
        i++;
        continue;
      }
      const field = FIELD_LINE.exec(line);
      if (field) {
        collectingAlternatives = field[1] === "alternativesConsidered";
        if (!collectingAlternatives) fields[field[1]] = field[2];
        i++;
        continue;
      }
      if (line.trim() === "") {
        i++;
        continue;
      }
      throw new InvalidDecisionEntryError(`Malformed line in decision entry ${id}: ${JSON.stringify(line)}`, {
        entryId: id,
      });
    }
    entries.push(
      validateDecisionEntry({ id, ...fields, alternativesConsidered: alternatives })
    );
  }
  return entries;
}
