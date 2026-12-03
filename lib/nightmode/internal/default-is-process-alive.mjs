/**
 * G2: liveness of a runner pid. `kill(pid, 0)` sends no signal; success or EPERM
 * (exists, owned by someone else) means alive, ESRCH means dead.
 */
export function defaultIsProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}
