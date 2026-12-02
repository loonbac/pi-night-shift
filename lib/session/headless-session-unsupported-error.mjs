export class HeadlessSessionUnsupportedError extends Error {
  constructor({ reason, arg = null }) {
    super(
      `Headless pi run refused (${reason}${arg ? `, arg ${JSON.stringify(arg)}` : ""}). ` +
        "Night-shift sessions must be real interactive pi TUI sessions (S5): " +
        "headless mode, mode \"print\" and the --print/-p flags are unsupported and are never silently degraded."
    );
    this.name = "HeadlessSessionUnsupportedError";
    this.reason = reason;
    this.arg = arg;
  }
}
