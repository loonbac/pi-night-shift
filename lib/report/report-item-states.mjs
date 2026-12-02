// Final states a report item may carry. `unverified` is report-only (S25):
// a `done` item without a `Risk:` line or with an unverified verdict is
// rendered as `unverified`, never as `done`.
export const REPORT_ITEM_STATES = Object.freeze([
  "queued",
  "claimed",
  "working",
  "blocked",
  "review",
  "failed",
  "done",
  "unverified",
]);
