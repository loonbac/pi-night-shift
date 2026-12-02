export class FanOutConflictError extends Error {
  constructor({ conflicts } = {}) {
    super(`fan-out conflict: ${conflicts.join("; ")}`);
    this.name = "FanOutConflictError";
    this.conflicts = conflicts;
  }
}
