export class InvalidBotMessageError extends Error {
  constructor({ field, reason }) {
    super(`Invalid bot message input (${field}): ${reason}`);
    this.name = "InvalidBotMessageError";
    this.field = field;
    this.reason = reason;
  }
}
