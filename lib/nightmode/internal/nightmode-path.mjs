import path from "node:path";

export function nightModePath(queueDir) {
  return path.join(queueDir, "nightmode.json");
}
