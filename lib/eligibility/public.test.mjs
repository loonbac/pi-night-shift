import test from "node:test";
import assert from "node:assert/strict";
import * as publicApi from "./public.mjs";

test("public.mjs exposes the eligibility API", () => {
  assert.equal(typeof publicApi.detectVerificationPath, "function");
  assert.equal(typeof publicApi.checkRepositoryEligibility, "function");
  assert.equal(typeof publicApi.assertRepositoryEligible, "function");
  assert.equal(typeof publicApi.IneligibleRepositoryError, "function");
});

test("IneligibleRepositoryError is a named Error subclass", () => {
  const err = new publicApi.IneligibleRepositoryError({ repositoryPath: "/x", reason: "no verification path", exitCode: 1 });
  assert.ok(err instanceof Error);
  assert.equal(err.name, "IneligibleRepositoryError");
  assert.equal(err.repositoryPath, "/x");
  assert.equal(err.reason, "no verification path");
  assert.equal(err.exitCode, 1);
});
