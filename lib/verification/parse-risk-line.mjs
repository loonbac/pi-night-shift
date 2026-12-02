// S25: every commit/task must carry a canonical `Risk:` line. A missing line, an
// item outside the 1..6 range, or a high-risk item without a non-empty reason is
// invalid. `raw` echoes the canonical form so callers can render it verbatim.
export function parseRiskLine(commitMessage) {
  const text = typeof commitMessage === "string" ? commitMessage : "";
  const lineMatch = text.match(/^Risk:\s*(.*)$/im);
  if (!lineMatch) {
    return { valid: false, isHighRisk: false, item: null, reason: "missing Risk: line", raw: null };
  }

  const content = lineMatch[1].trim();
  if (/^none$/i.test(content)) {
    return { valid: true, isHighRisk: false, item: null, reason: null, raw: "Risk: none" };
  }

  const itemMatch = content.match(/^item\s+(\d+)\s*\((.+)\)$/);
  if (itemMatch) {
    const item = Number(itemMatch[1]);
    const reason = itemMatch[2].trim();
    if (item < 1 || item > 6) {
      return { valid: false, isHighRisk: false, item: null, reason: "risk item must be in 1..6", raw: null };
    }
    if (reason.length === 0) {
      return { valid: false, isHighRisk: false, item: null, reason: "high-risk item requires a non-empty reason", raw: null };
    }
    return { valid: true, isHighRisk: true, item, reason, raw: `Risk: item ${item} (${reason})` };
  }

  if (/^item\s+\d+/.test(content)) {
    return { valid: false, isHighRisk: false, item: null, reason: "high-risk item requires a reason in the form item N (reason)", raw: null };
  }

  return { valid: false, isHighRisk: false, item: null, reason: "unrecognized Risk: line", raw: null };
}
