import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { detectVerificationPath } from "./detect-verification-path.mjs";

async function makeTempRepo() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "eligibility-"));
  return dir;
}

async function writeExecutable(filePath, content) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content, { mode: 0o755 });
}

test("explicit verificationCommand wins over detected files", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 0\n");
    const result = await detectVerificationPath(repo, {
      verificationCommand: { command: "/usr/bin/env", args: ["node", "-e", "process.exit(0)"] },
    });
    assert.equal(result.found, true);
    assert.equal(result.kind, "explicit");
    assert.equal(result.command, "/usr/bin/env");
    assert.deepEqual(result.args, ["node", "-e", "process.exit(0)"]);
    assert.equal(result.source, "verificationCommand");
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("executable ci/checks is detected", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 0\n");
    const result = await detectVerificationPath(repo, {});
    assert.equal(result.found, true);
    assert.equal(result.kind, "ci/checks");
    assert.equal(result.source, "ci/checks");
    assert.equal(result.command, path.join(repo, "ci", "checks"));
    assert.deepEqual(result.args, []);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("non-executable ci/checks is ignored", async () => {
  const repo = await makeTempRepo();
  try {
    await fs.mkdir(path.join(repo, "ci"), { recursive: true });
    await fs.writeFile(path.join(repo, "ci", "checks"), "#!/bin/sh\nexit 0\n");
    const result = await detectVerificationPath(repo, {});
    assert.equal(result.found, false);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("executable scripts/verify is detected", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "scripts", "verify"), "#!/bin/sh\nexit 0\n");
    const result = await detectVerificationPath(repo, {});
    assert.equal(result.found, true);
    assert.equal(result.kind, "scripts/verify");
    assert.equal(result.source, "scripts/verify");
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("executable scripts/test is detected when scripts/verify is absent", async () => {
  const repo = await makeTempRepo();
  try {
    await writeExecutable(path.join(repo, "scripts", "test"), "#!/bin/sh\nexit 0\n");
    const result = await detectVerificationPath(repo, {});
    assert.equal(result.found, true);
    assert.equal(result.kind, "scripts/test");
    assert.equal(result.source, "scripts/test");
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("package.json with a real non-placeholder scripts.test is detected", async () => {
  const repo = await makeTempRepo();
  try {
    await fs.writeFile(
      path.join(repo, "package.json"),
      JSON.stringify({ name: "x", scripts: { test: 'node -e "process.exit(0)"' } })
    );
    const result = await detectVerificationPath(repo, {});
    assert.equal(result.found, true);
    assert.equal(result.kind, "package.json");
    assert.equal(result.source, "package.json");
    assert.equal(result.command, "npm");
    assert.deepEqual(result.args, ["test"]);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("npm placeholder scripts.test is rejected", async () => {
  const repo = await makeTempRepo();
  try {
    await fs.writeFile(
      path.join(repo, "package.json"),
      JSON.stringify({ name: "x", scripts: { test: 'echo "Error: no test specified" && exit 1' } })
    );
    const result = await detectVerificationPath(repo, {});
    assert.equal(result.found, false);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("empty scripts.test is ignored", async () => {
  const repo = await makeTempRepo();
  try {
    await fs.writeFile(
      path.join(repo, "package.json"),
      JSON.stringify({ name: "x", scripts: { test: "" } })
    );
    const result = await detectVerificationPath(repo, {});
    assert.equal(result.found, false);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("Makefile with a test: target is detected", async () => {
  const repo = await makeTempRepo();
  try {
    await fs.writeFile(path.join(repo, "Makefile"), "test:\n\t@echo ok\n");
    const result = await detectVerificationPath(repo, {});
    assert.equal(result.found, true);
    assert.equal(result.kind, "make");
    assert.equal(result.source, "Makefile");
    assert.equal(result.command, "make");
    assert.deepEqual(result.args, ["test"]);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("Makefile with only a check: target is detected", async () => {
  const repo = await makeTempRepo();
  try {
    await fs.writeFile(path.join(repo, "Makefile"), "check:\n\t@echo ok\n");
    const result = await detectVerificationPath(repo, {});
    assert.equal(result.found, true);
    assert.equal(result.kind, "make");
    assert.deepEqual(result.args, ["check"]);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("no verification path present returns found:false with a reason", async () => {
  const repo = await makeTempRepo();
  try {
    const result = await detectVerificationPath(repo, {});
    assert.equal(result.found, false);
    assert.equal(typeof result.reason, "string");
    assert.ok(result.reason.length > 0);
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});

test("verificationCommand must be { command, args }", async () => {
  const repo = await makeTempRepo();
  try {
    await assert.rejects(() => detectVerificationPath(repo, { verificationCommand: "npm" }), TypeError);
    await assert.rejects(
      () => detectVerificationPath(repo, { verificationCommand: { command: "", args: [] } }),
      TypeError
    );
    await assert.rejects(
      () => detectVerificationPath(repo, { verificationCommand: { command: "npm", args: "x" } }),
      TypeError
    );
  } finally {
    await fs.rm(repo, { recursive: true, force: true });
  }
});
