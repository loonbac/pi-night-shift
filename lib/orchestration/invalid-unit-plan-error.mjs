export class InvalidUnitPlanError extends Error {
  constructor({ unitIndex, reason } = {}) {
    super(`invalid ODD unit plan: ${reason}`);
    this.name = "InvalidUnitPlanError";
    this.unitIndex = unitIndex;
    this.reason = reason;
  }
}
