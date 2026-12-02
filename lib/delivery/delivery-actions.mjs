// S11: delivery is exactly commit, push and PR. S12: merge, deploy, release,
// closing issues and force-push are human-only. S21: default branches are shared.
export const PERMITTED_DELIVERY_ACTIONS = Object.freeze(["commit", "push", "open-pr"]);

export const FORBIDDEN_DELIVERY_ACTIONS = Object.freeze([
  "merge",
  "deploy",
  "release",
  "close-issue",
  "force-push",
]);

export const DEFAULT_BRANCHES = Object.freeze(["main", "master"]);
