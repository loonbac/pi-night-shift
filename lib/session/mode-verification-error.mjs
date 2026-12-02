export class ModeVerificationError extends Error {
  constructor({ stage, sessionName, attempts, paneExcerpt = "", cleanup = null }) {
    const excerpt = String(paneExcerpt ?? "").trim().slice(-500);
    super(
      `super-yolo verification failed at stage ${JSON.stringify(stage)} for tmux session ` +
        `${JSON.stringify(sessionName)} after ${attempts} attempt(s); the objective was never sent. ` +
        `Pane excerpt: ${excerpt || "(empty pane)"}`
    );
    this.name = "ModeVerificationError";
    this.stage = stage;
    this.sessionName = sessionName;
    this.attempts = attempts;
    this.paneExcerpt = paneExcerpt;
    this.cleanup = cleanup;
  }
}
