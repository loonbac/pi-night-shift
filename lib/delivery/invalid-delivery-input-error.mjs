export class InvalidDeliveryInputError extends Error {
  constructor(message, { field } = {}) {
    super(message);
    this.name = "InvalidDeliveryInputError";
    this.field = field;
  }
}
