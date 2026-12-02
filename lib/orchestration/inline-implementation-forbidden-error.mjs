export class InlineImplementationForbiddenError extends Error {
  constructor({ unit, reason } = {}) {
    super(`inline implementation is forbidden: ${reason}`);
    this.name = "InlineImplementationForbiddenError";
    this.unit = unit;
    this.reason = reason;
  }
}
