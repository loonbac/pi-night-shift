/**
 * Unique tmux session name per work item, derived from the item id.
 * tmux session names may not contain dots or colons, so anything outside
 * [A-Za-z0-9_-] collapses to "-". Each item gets its own session; no shared
 * long-lived session is ever reused (S4).
 */
export function tmuxSessionName(itemId) {
  const sanitized = String(itemId).replace(/[^A-Za-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return `night-shift-${sanitized || "item"}`;
}
