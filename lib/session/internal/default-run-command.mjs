import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

/**
 * Default command runner: executes a real binary via execFile and resolves
 * { stdout, stderr }. Rejects (with err.code / err.stderr) on non-zero exit,
 * so callers can wrap failures in their named domain errors. Injectable into
 * every session function for tests.
 */
export async function defaultRunCommand(command, args = [], { cwd } = {}) {
  const { stdout, stderr } = await execFileAsync(command, args, {
    cwd,
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  return { stdout, stderr };
}
