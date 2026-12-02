export class TmuxUnavailableError extends Error {
  constructor({ cause = null } = {}) {
    super(
      "tmux is not available (tmux -V failed). Night-shift runs each item inside its own tmux session, so tmux is required.",
      { cause }
    );
    this.name = "TmuxUnavailableError";
  }
}
