export class InvalidRecordError extends Error {
  constructor(message, { recordId, cause } = {}) {
    super(message, { cause });
    this.name = "InvalidRecordError";
    this.recordId = recordId;
  }
}
