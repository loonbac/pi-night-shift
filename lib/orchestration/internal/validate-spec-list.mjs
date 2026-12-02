/**
 * Shared validation for a `specs` list: must be a non-empty array of `S#`
 * strings (e.g. "S18", "S20"). Returns `{ valid, specs, reason }` where
 * `specs` is the trimmed, validated array when valid.
 */
export function validateSpecList(specs) {
  if (!Array.isArray(specs) || specs.length === 0) {
    return { valid: false, specs: null, reason: "specs must be a non-empty array" };
  }
  const trimmed = [];
  for (const spec of specs) {
    if (typeof spec !== "string" || !/^S\d+$/.test(spec.trim())) {
      return { valid: false, specs: null, reason: `specs entries must be S# strings, got ${JSON.stringify(spec)}` };
    }
    trimmed.push(spec.trim());
  }
  return { valid: true, specs: trimmed };
}
