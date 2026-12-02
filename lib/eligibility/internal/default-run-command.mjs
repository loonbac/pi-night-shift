import { execFile } from "node:child_process";

/**
 * Default verification runner: executes a real binary via execFile and always
 * resolves with `{ stdout, stderr, exitCode }`. Non-zero exits resolve with the
 * numeric exitCode; a timeout resolves with `exitCode: null, timedOut: true`;
 * a spawn error resolves with `exitCode: null, spawnError: <message>`. This
 * lets `checkRepositoryEligibility` observe the outcome instead of rejecting.
 */
export function defaultRunCommand(command, args = [], { cwd, timeout } = {}) {
  return new Promise((resolve) => {
    execFile(command, args, {
      cwd,
      timeout,
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    }, (error, stdout, stderr) => {
      if (error === null) {
        resolve({ stdout, stderr, exitCode: 0 });
        return;
      }
      // execFile terminates a timed-out child with SIGTERM.
      if (error.killed === true && error.signal === "SIGTERM") {
        resolve({ stdout, stderr, exitCode: null, timedOut: true });
        return;
      }
      if (typeof error.code === "number") {
        resolve({ stdout, stderr, exitCode: error.code });
        return;
      }
      // Spawn error (e.g. ENOENT / EACCES): code is a string, not a number.
      resolve({ stdout, stderr, exitCode: null, spawnError: error.message });
    });
  });
}
