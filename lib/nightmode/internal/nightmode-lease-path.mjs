import path from "node:path";

export function nightModeLeasePath(queueDir) {
  return path.join(queueDir, "nightmode.runner.lock");
}
