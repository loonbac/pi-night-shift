export class InvalidWatchdogConfigError extends Error {
  constructor(message, { field = null, value = undefined, itemId = null, cause } = {}) {
    super(`Invalid watchdog config: ${message}`, { cause });
    this.name = "InvalidWatchdogConfigError";
    this.field = field;
    this.value = value;
    this.itemId = itemId;
  }
}
