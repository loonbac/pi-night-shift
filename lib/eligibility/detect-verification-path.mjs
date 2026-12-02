import fs from "node:fs/promises";
import path from "node:path";

const NPM_TEST_PLACEHOLDER = 'echo "Error: no test specified" && exit 1';

async function isExecutableFile(filePath) {
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) {
      return false;
    }
    await fs.access(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function readMaybe(filePath) {
  try {
    return await fs.readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

/**
 * Detects the repository's verification path in priority order (S16):
 *
 *  1. explicit `verificationCommand` as `{ command, args }`;
 *  2. executable `ci/checks`;
 *  3. executable `scripts/verify` or `scripts/test`;
 *  4. `package.json` with a real non-placeholder `scripts.test` (npm's
 *     default `echo "Error: no test specified" && exit 1` is rejected);
 *  5. `Makefile` with a `test:` or `check:` target.
 *
 * Returns `{ found: true, kind, command, args, source }` or
 * `{ found: false, reason }`.
 */
export async function detectVerificationPath(repositoryPath, { verificationCommand } = {}) {
  if (verificationCommand !== undefined && verificationCommand !== null) {
    if (typeof verificationCommand !== "object" || verificationCommand === null) {
      throw new TypeError("verificationCommand must be an object { command, args }");
    }
    const { command, args = [] } = verificationCommand;
    if (typeof command !== "string" || command.length === 0) {
      throw new TypeError("verificationCommand.command must be a non-empty string");
    }
    if (!Array.isArray(args)) {
      throw new TypeError("verificationCommand.args must be an array");
    }
    return { found: true, kind: "explicit", command, args: [...args], source: "verificationCommand" };
  }

  const ciChecks = path.join(repositoryPath, "ci", "checks");
  if (await isExecutableFile(ciChecks)) {
    return { found: true, kind: "ci/checks", command: ciChecks, args: [], source: "ci/checks" };
  }

  for (const rel of ["scripts/verify", "scripts/test"]) {
    const candidate = path.join(repositoryPath, rel);
    if (await isExecutableFile(candidate)) {
      return { found: true, kind: rel, command: candidate, args: [], source: rel };
    }
  }

  const packageJsonRaw = await readMaybe(path.join(repositoryPath, "package.json"));
  if (packageJsonRaw !== null) {
    try {
      const packageJson = JSON.parse(packageJsonRaw);
      const testScript = packageJson?.scripts?.test;
      if (typeof testScript === "string" && testScript.trim().length > 0 && testScript.trim() !== NPM_TEST_PLACEHOLDER) {
        return { found: true, kind: "package.json", command: "npm", args: ["test"], source: "package.json" };
      }
    } catch {
      // malformed package.json: fall through
    }
  }

  const makefile = await readMaybe(path.join(repositoryPath, "Makefile"));
  if (makefile !== null) {
    const lines = makefile.split("\n");
    if (lines.some((line) => /^\s*test\s*:/.test(line))) {
      return { found: true, kind: "make", command: "make", args: ["test"], source: "Makefile" };
    }
    if (lines.some((line) => /^\s*check\s*:/.test(line))) {
      return { found: true, kind: "make", command: "make", args: ["check"], source: "Makefile" };
    }
  }

  return { found: false, reason: `no executable verification path found in ${repositoryPath}` };
}
