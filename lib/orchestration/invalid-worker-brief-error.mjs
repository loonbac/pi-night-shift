export class InvalidWorkerBriefError extends Error {
  constructor({ field, reason } = {}) {
    super(`invalid worker brief: ${reason}`);
    this.name = "InvalidWorkerBriefError";
    this.field = field;
    this.reason = reason;
  }
}
