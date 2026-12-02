export class ForbiddenDeliveryActionError extends Error {
  constructor({ action, reason, command, args }) {
    const target = command !== undefined ? ` (command: ${command}${args ? ` ${args.join(" ")}` : ""})` : "";
    super(`Forbidden delivery action ${JSON.stringify(action)}: ${reason}${target}`);
    this.name = "ForbiddenDeliveryActionError";
    this.action = action;
    this.reason = reason;
    this.command = command;
    this.args = args;
  }
}
