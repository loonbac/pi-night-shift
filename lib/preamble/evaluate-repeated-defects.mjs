import { InvalidDefectInputError } from "./invalid-defect-input-error.mjs";

// S19: a repeated mistake becomes structure, not prose. When the same review
// defect appears `threshold` times (default 3), the resolution is a structural
// build-red check (lint rule, type, test or script), never another prompt
// instruction. Defects that stay below threshold remain in `belowThreshold`.
// `signature` is normalized (trimmed, lowercased, whitespace collapsed) so
// spelling/whitespace variants of the same defect group together.
function normalizeSignature(signature) {
  return String(signature).trim().toLowerCase().replace(/\s+/g, " ");
}

function suggestStructuralCheckKind(category) {
  const c = String(category ?? "").toLowerCase();
  if (/\blint\b|style|format/.test(c)) return "lint-rule";
  if (/\btype|typing/.test(c)) return "type";
  if (/\btest/.test(c)) return "test";
  return "script";
}

export function evaluateRepeatedDefects(findings, { threshold = 3 } = {}) {
  if (!Array.isArray(findings)) {
    throw new InvalidDefectInputError("findings must be an array of review findings");
  }
  if (typeof threshold !== "number" || !Number.isInteger(threshold) || threshold < 2) {
    throw new InvalidDefectInputError("threshold must be an integer >= 2");
  }
  const groups = new Map();
  for (const finding of findings) {
    if (typeof finding !== "object" || finding === null) {
      throw new InvalidDefectInputError("each finding must be an object");
    }
    const { signature } = finding;
    if (typeof signature !== "string" || signature.trim() === "") {
      throw new InvalidDefectInputError("each finding must carry a non-empty string signature");
    }
    const key = normalizeSignature(signature);
    if (!groups.has(key)) {
      groups.set(key, { signature: key, count: 0, category: finding.category });
    }
    groups.get(key).count += 1;
  }

  const escalations = [];
  const belowThreshold = [];
  for (const { signature, count, category } of groups.values()) {
    if (count >= threshold) {
      const suggestedKind = suggestStructuralCheckKind(category);
      escalations.push({
        signature,
        count,
        resolution: "structural-check",
        suggestedKind,
        forbidPromptProse: true,
        summary: `Repeated defect "${signature}" seen ${count} times across reviews; convert it to a structural check (${suggestedKind}) that turns the build red instead of adding another prompt instruction.`,
      });
    } else {
      belowThreshold.push({ signature, count });
    }
  }
  return { escalations, belowThreshold };
}
