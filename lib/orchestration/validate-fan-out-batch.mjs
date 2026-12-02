import { FanOutConflictError } from "./fan-out-conflict-error.mjs";

function normalizeSurface(surface) {
  let s = surface.trim();
  while (s.startsWith("./")) s = s.slice(2);
  s = s.replace(/\/+$/, "");
  return s;
}

function surfacesOverlap(a, b) {
  const A = normalizeSurface(a);
  const B = normalizeSurface(b);
  if (A === B) return true;
  const ABase = A.replace(/\/\*\*$/, "");
  const BBase = B.replace(/\/\*\*$/, "");
  // Path-prefix overlap: one surface is a directory of (or equal to the base
  // of) the other.
  if (BBase.startsWith(ABase + "/") || ABase.startsWith(BBase + "/")) return true;
  // Explicit glob coverage: "lib/queue/**" also covers "lib/queue" itself.
  if (A.endsWith("/**") && (BBase === ABase || BBase.startsWith(ABase + "/"))) return true;
  if (B.endsWith("/**") && (ABase === BBase || ABase.startsWith(BBase + "/"))) return true;
  return false;
}

/**
 * Enforces bounded, disjoint fan-out (S20). Checks a non-empty array, a
 * `maxConcurrency` cap, distinct `worktreePath` per writing worker, and
 * disjoint `allowedEditSurfaces` across all workers (exact collisions,
 * path-prefix overlaps and glob overlaps). Throws `FanOutConflictError`
 * listing the exact bound/overlap violation; otherwise returns a frozen copy
 * of the briefs.
 */
export function validateFanOutBatch(briefs, { maxConcurrency = 4 } = {}) {
  if (!Array.isArray(briefs) || briefs.length === 0) {
    throw new FanOutConflictError({ conflicts: ["briefs must be a non-empty array"] });
  }

  const conflicts = [];

  if (briefs.length > maxConcurrency) {
    conflicts.push(`fan-out exceeds maxConcurrency=${maxConcurrency}: got ${briefs.length} briefs`);
  }

  const seenWorktrees = new Map();
  for (let i = 0; i < briefs.length; i += 1) {
    const brief = briefs[i];
    if (typeof brief !== "object" || brief === null) {
      conflicts.push(`brief at index ${i} is not an object`);
      continue;
    }
    const worktree = brief.worktreePath;
    if (typeof worktree !== "string" || worktree.trim().length === 0) {
      conflicts.push(`brief at index ${i} has no worktreePath for a writing worker`);
    } else if (seenWorktrees.has(worktree)) {
      conflicts.push(`worktreePath ${JSON.stringify(worktree)} is shared by brief ${seenWorktrees.get(worktree)} and brief ${i}`);
    } else {
      seenWorktrees.set(worktree, i);
    }
    const surfaces = brief.allowedEditSurfaces;
    if (!Array.isArray(surfaces) || surfaces.length === 0) {
      conflicts.push(`brief at index ${i} has no allowedEditSurfaces`);
    }
  }

  for (let i = 0; i < briefs.length; i += 1) {
    for (let j = i + 1; j < briefs.length; j += 1) {
      const a = briefs[i]?.allowedEditSurfaces;
      const b = briefs[j]?.allowedEditSurfaces;
      if (!Array.isArray(a) || !Array.isArray(b)) continue;
      for (const sa of a) {
        for (const sb of b) {
          if (surfacesOverlap(sa, sb)) {
            conflicts.push(`edit surface ${JSON.stringify(sa)} (brief ${i}) overlaps ${JSON.stringify(sb)} (brief ${j})`);
          }
        }
      }
    }
  }

  if (conflicts.length > 0) {
    throw new FanOutConflictError({ conflicts });
  }

  return Object.freeze(briefs.slice());
}
