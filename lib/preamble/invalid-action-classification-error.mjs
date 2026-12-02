// Named domain error for the S21 reversible/irreversible classifier.
export class InvalidActionClassificationError extends Error {
  constructor(message, { action, cause } = {}) {
    super(message, { cause });
    this.name = "InvalidActionClassificationError";
    this.action = action;
  }
}
