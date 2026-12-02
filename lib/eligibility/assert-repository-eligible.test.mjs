import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { assertRepositoryEligible } from "./assert-repository-eligible.mjs";
import { IneligibleRepositoryError } from "./ineligible-repository-error.mjs";

async function makeTempRepo() {
  return fs.mkdtemp(path.join(os.tmpdir(), "eligibility-"));
}

async function writeExecutable(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, { mode: 0o755 });
}

test("assertRepositoryEligible returns the evidence when eligible", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 0\n");
    const evidence = await assertRepositoryEligible({ repositoryPath: repo });
    assert.equal(evidence.eligible, true);
    assert.equal(evidence.exitCode, 0);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("assertRepositoryEligible throws IneligibleRepositoryError when ineligible", async () => {
  const repo = await makeTempRepo();
  try {
    await assert.rejects(
      () => assertRepositoryEligible({ repositoryPath: repo, runCommand: async () => ({ stdout: "", stderr: "", exitCode: 0 }) }),
      (err) => {
        assert.ok(err instanceof IneligibleRepositoryError);
        assert.equal(err.name, "IneligibleRepositoryError");
        assert.equal(err.repositoryPath, repo);
        assert.equal(typeof err.reason, "string");
        assert.equal(err.exitCode, null);
        return true;
      }
    );
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("assertRepositoryEligible throws on failing verification with the observed exit code", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 3\n");
    await assert.rejects(
      () => assertRepositoryEligible({ repositoryPath: repo }),
      (err) => {
        assert.ok(err instanceof IneligibleRepositoryError);
        assert.equal(err.exitCode, 3);
        return true;
      }
    );
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});
