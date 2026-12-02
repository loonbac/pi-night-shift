// S15: provider consent, maintenance authorization and opaque-token decisions are
// the human's, always. This inspector only detects them; it never answers.
const HUMAN_GATES = Object.freeze([
  Object.freeze({
    gateKind: "provider-consent",
    pattern: /consent\s*binding|answer[-\s]?consent|provider[-\s]consent/i,
  }),
  Object.freeze({
    gateKind: "maintenance-authorization",
    pattern: /maintenance[-\s]authorization|\breclaim\b|\breset\b/i,
  }),
  Object.freeze({
    gateKind: "opaque-token",
    pattern: /allow\s*custom\s*response["']?\s*:\s*["']?false|opaque[-\s]token/i,
  }),
]);

function toText(input) {
  if (typeof input === "string") return input;
  if (input === null || input === undefined) return "";
  if (typeof input === "object") {
    try {
      return JSON.stringify(input);
    } catch {
      return String(input);
    }
  }
  return String(input);
}

export function inspectHumanGate(promptOrEvent) {
  const text = toText(promptOrEvent);
  for (const gate of HUMAN_GATES) {
    const match = text.match(gate.pattern);
    if (match !== null) {
      return { gateKind: gate.gateKind, detail: match[0] };
    }
  }
  return null;
}
