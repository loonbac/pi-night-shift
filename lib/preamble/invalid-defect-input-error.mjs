// Named domain error for the S19 repeated-defect escalation detector.
export class InvalidDefectInputError extends Error {
  constructor(message, { cause } = {}) {
    super(message, { cause });
    this.name = "InvalidDefectInputError";
  }
}
