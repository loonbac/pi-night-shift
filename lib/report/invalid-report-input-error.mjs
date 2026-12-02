export class InvalidReportInputError extends Error {
  constructor(message, { itemId, cause } = {}) {
    super(message, { cause });
    this.name = "InvalidReportInputError";
    this.itemId = itemId;
  }
}
