export class InvalidDecisionEntryError extends Error {
  constructor(message, { entryId, field, cause } = {}) {
    super(message, { cause });
    this.name = "InvalidDecisionEntryError";
    this.entryId = entryId;
    this.field = field;
  }
}
