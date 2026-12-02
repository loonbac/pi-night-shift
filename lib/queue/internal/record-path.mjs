import path from "node:path";

export function recordPath(queueDir, id) {
  return path.join(queueDir, `${id}.json`);
}

export function lockPath(queueDir, id) {
  return path.join(queueDir, `${id}.lock`);
}
