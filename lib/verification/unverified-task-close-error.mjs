// Named domain error thrown by assertTaskCloseVerified when the task-close gate
// reports the task as unverified (S25).
export class UnverifiedTaskCloseError extends Error {
  constructor({ finalState, gaps } = {}) {
    const gapList = Array.isArray(gaps) ? gaps : [];
    super(`Task close unverified: ${finalState ?? "unverified"} (${gapList.join("; ")})`);
    this.name = "UnverifiedTaskCloseError";
    this.finalState = finalState ?? "unverified";
    this.gaps = gapList;
  }
}
