export class InvalidPreambleInputError extends Error {
  constructor(message, { field, cause } = {}) {
    super(message, { cause });
    this.name = "InvalidPreambleInputError";
    this.field = field;
  }
}
