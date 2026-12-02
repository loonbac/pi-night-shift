import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { checkRepositoryEligibility } from "./check-repository-eligibility.mjs";
import { detectVerificationPath } from "./detect-verification-path.mjs";

async function makeTempRepo() {
  return fs.mkdtemp(path.join(os.tmpdir(), "eligibility-"));
}

async function writeExecutable(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, { mode: 0o755 });
}

// ---- unit tests with injected runCommand ----

test("injected runCommand returning exit 0 marks the repo eligible", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 0\n");
    let called = null;
    const runCommand = async (command, args, options) => {
      called = { command, args, options };
      return { stdout: "ok\n", stderr: "", exitCode: 0 };
    };
    const result = await checkRepositoryEligibility({ repositoryPath: repo, runCommand });
    assert.equal(result.eligible, true);
    assert.equal(result.exitCode, 0);
    assert.equal(result.verificationPath.kind, "ci/checks");
    assert.equal(called.command, path.join(repo, "ci", "checks"));
    assert.equal(called.options.cwd, repo);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("injected runCommand returning non-zero exit marks the repo ineligible with output", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 1\n");
    const runCommand = async () => ({ stdout: "boom\n", stderr: "", exitCode: 1 });
    const result = await checkRepositoryEligibility({ repositoryPath: repo, runCommand });
    assert.equal(result.eligible, false);
    assert.equal(result.exitCode, 1);
    assert.ok(result.reason.includes("1"));
    assert.ok(result.observedOutput.includes("boom"));
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("injected runCommand reporting a timeout marks the repo ineligible", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 0\n");
    const runCommand = async () => ({ stdout: "", stderr: "", exitCode: null, timedOut: true });
    const result = await checkRepositoryEligibility({ repositoryPath: repo, runCommand, timeoutMs: 100 });
    assert.equal(result.eligible, false);
    assert.ok(result.reason.includes("timed out"));
    assert.equal(result.verificationPath.kind, "ci/checks");
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("injected runCommand reporting a spawn error marks the repo ineligible", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 0\n");
    const runCommand = async () => ({ stdout: "", stderr: "", exitCode: null, spawnError: "ENOENT: no such file" });
    const result = await checkRepositoryEligibility({ repositoryPath: repo, runCommand });
    assert.equal(result.eligible, false);
    assert.ok(result.reason.includes("could not run"));
    assert.equal(result.exitCode, null);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("missing repository path returns ineligible with null verificationPath", async () => {
  const missing = path.join(os.tmpdir(), "eligibility-does-not-exist-" + Date.now());
  const result = await checkRepositoryEligibility({ repositoryPath: missing, runCommand: async () => ({ stdout: "", stderr: "", exitCode: 0 }) });
  assert.equal(result.eligible, false);
  assert.equal(result.verificationPath, null);
  assert.equal(result.exitCode, null);
  assert.equal(result.observedOutput, "");
});

test("a file as repositoryPath is not eligible", async () => {
  const repo = await makeTempRepo();
  try {
    const filePath = path.join(repo, "some-file");
    await fs.writeFile(filePath, "x");
    const result = await checkRepositoryEligibility({ repositoryPath: filePath, runCommand: async () => ({ stdout: "", stderr: "", exitCode: 0 }) });
    assert.equal(result.eligible, false);
    assert.ok(result.reason.includes("not a directory"));
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("no verification path returns ineligible with null verificationPath", async () => {
  const repo = await makeTempRepo();
  try {
    const result = await checkRepositoryEligibility({ repositoryPath: repo, runCommand: async () => ({ stdout: "", stderr: "", exitCode: 0 }) });
    assert.equal(result.eligible, false);
    assert.equal(result.verificationPath, null);
    assert.equal(result.exitCode, null);
    assert.equal(result.observedOutput, "");
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

// ---- integration tests with real execution ----

test("integration: executable ci/checks exiting 0 makes the repo eligible", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 0\n");
    const result = await checkRepositoryEligibility({ repositoryPath: repo });
    assert.equal(result.eligible, true);
    assert.equal(result.exitCode, 0);
    assert.equal(result.verificationPath.kind, "ci/checks");
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("integration: real package.json scripts.test makes the repo eligible", async () => {
  const repo = await makeTempRepo();
  try {
    await fs.writeFile(
      path.join(repo, "package.json"),
      JSON.stringify({ name: "x", scripts: { test: 'node -e "process.exit(0)"' } })
    );
    const result = await checkRepositoryEligibility({ repositoryPath: repo });
    assert.equal(result.eligible, true);
    assert.equal(result.exitCode, 0);
    assert.equal(result.verificationPath.kind, "package.json");
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("integration: npm placeholder scripts.test is refused", async () => {
  const repo = await makeTempRepo();
  try {
    await fs.writeFile(
      path.join(repo, "package.json"),
      JSON.stringify({ name: "x", scripts: { test: 'echo "Error: no test specified" && exit 1' } })
    );
    const result = await checkRepositoryEligibility({ repositoryPath: repo });
    assert.equal(result.eligible, false);
    assert.equal(result.verificationPath, null);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("integration: repo with no verification script is refused", async () => {
  const repo = await makeTempRepo();
  try {
    const result = await checkRepositoryEligibility({ repositoryPath: repo });
    assert.equal(result.eligible, false);
    assert.equal(result.verificationPath, null);
    assert.equal(result.exitCode, null);
    assert.equal(result.observedOutput, "");
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("integration: failing verification script (exit 1) is refused with exit code and output", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\necho \"failing verification\"\nexit 1\n");
    const result = await checkRepositoryEligibility({ repositoryPath: repo });
    assert.equal(result.eligible, false);
    assert.equal(result.exitCode, 1);
    assert.ok(result.reason.includes("1"));
    assert.ok(result.observedOutput.includes("failing verification"));
    assert.equal(result.verificationPath.kind, "ci/checks");
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("detectVerificationPath is exported and consistent", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 0\n");
    const detected = await detectVerificationPath(repo, {});
    assert.equal(detected.found, true);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});
