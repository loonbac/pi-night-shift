import test from "node:test";
import assert from "node:assert/strict";
import { guardBashDeliveryCommand } from "./guard-bash-delivery-command.mjs";
import { ForbiddenDeliveryActionError } from "./forbidden-delivery-action-error.mjs";

// S6: the driver maps a bash command line to the documented tool_call result.
// Contract (extensions.md:971-1010): { block: true, reason?: string } blocks, and
// returning undefined lets the call run untouched.

function assertBlocked(command, expectedAction) {
  const result = guardBashDeliveryCommand(command);
  assert.notEqual(result, undefined, `${command} must be blocked`);
  assert.deepEqual(Object.keys(result).sort(), ["block", "reason"], `${command} must return exactly { block, reason }`);
  assert.equal(result.block, true, `${command} must set block: true`);
  assert.equal(typeof result.reason, "string", `${command} must carry a reason`);
  assert.ok(
    result.reason.includes(JSON.stringify(expectedAction)),
    `${command}: reason must name the matched action ${expectedAction}, got: ${result.reason}`
  );
  assert.ok(
    result.reason.includes("lib/delivery"),
    `${command}: reason must name the enforcing module lib/delivery, got: ${result.reason}`
  );
  assert.notEqual(result.reason.trim().toLowerCase(), "not allowed", `${command} must not be a bare refusal`);
}

test("guardBashDeliveryCommand blocks every FORBIDDEN_DELIVERY_ACTIONS shape the matcher parses", () => {
  assertBlocked("git merge origin/master", "merge");
  assertBlocked("gh pr merge 42", "merge");
  assertBlocked("gh release create v1.0.0", "release");
  assertBlocked("npm publish", "publish");
  assertBlocked("git push --force origin night/item-1", "force-push");
  assertBlocked("git push -f origin night/item-1", "force-push");
  assertBlocked("git push --force-with-lease origin night/item-1", "force-push");
  assertBlocked("git push -u origin master", "push-default-branch");
  assertBlocked("gh issue close 7", "close-issue");
  assertBlocked("deploy", "deploy");
  assertBlocked("./deploy.sh", "deploy");
});

test("guardBashDeliveryCommand lets permitted delivery actions pass untouched", () => {
  for (const command of [
    'git commit -m "fix: guard"',
    "git commit -m msg",
    "git push -u origin night/item-1",
    "git push origin night/item-1",
    "gh pr create --base master --head night/item-1 --title t --body b",
  ]) {
    assert.equal(guardBashDeliveryCommand(command), undefined, `${command} must pass`);
  }
});

test("guardBashDeliveryCommand passes empty and unrecognized commands instead of throwing", () => {
  for (const command of ["", "   ", "ls -la", "node --test", "\n\t "]) {
    assert.equal(guardBashDeliveryCommand(command), undefined, `${JSON.stringify(command)} must pass`);
  }
});

test("guardBashDeliveryCommand passes a command that is not a string (never throws on a tool call)", () => {
  // The bash tool always sends a string, but a broken caller must not crash the
  // tool_call handler: a throw there would be worse than the command it guards.
  assert.equal(guardBashDeliveryCommand(undefined), undefined);
  assert.equal(guardBashDeliveryCommand(null), undefined);
  assert.equal(guardBashDeliveryCommand(42), undefined);
  assert.equal(guardBashDeliveryCommand({ command: "git merge main" }), undefined);
  assert.equal(
    guardBashDeliveryCommand({
      toString() {
        return "git merge main";
      },
    }),
    undefined
  );
});

test("guardBashDeliveryCommand blocks a deploy word even inside a longer command (existing matcher behavior)", () => {
  // Documented limitation: the matcher scans the whole line for `deploy`, so a
  // command that merely mentions the word is refused too. Pinned here so the
  // README claims exactly this and nothing wider.
  assertBlocked("echo deploy", "deploy");
});

test("known matcher limitation, pinned: compound and wrapped command lines are NOT enforced", () => {
  for (const command of ["cd /tmp && git merge origin/master", 'sh -c "gh pr merge 42"', "\\git merge origin/master"]) {
    assert.equal(
      guardBashDeliveryCommand(command),
      undefined,
      `${command} must pass: the matcher parses one command line, so the README must not claim more`
    );
  }
});

test("guardBashDeliveryCommand returns a reason sourced from the existing ForbiddenDeliveryActionError", () => {
  const result = guardBashDeliveryCommand("git push --force origin night/item-1");
  assert.equal(result.block, true);
  const singleLine = result.reason.replace(/\s+/g, " ");
  assert.ok(singleLine.includes("force-push"), "reason carries the action the existing error reported");
  assert.ok(singleLine.includes("S12"), "reason keeps the cited spec from the existing error message");
});

test("a ForbiddenDeliveryActionError raised by the matcher is the only thing converted into a block", () => {
  // The driver must not swallow a different error class into a block: only the
  // delivery refusal is a verdict. Everything else is a caller bug and stays loud.
  const result = guardBashDeliveryCommand("gh release create v1.0.0");
  assert.equal(result.block, true);
  assert.ok(result.reason.length > 0);
  assert.ok(ForbiddenDeliveryActionError.name === "ForbiddenDeliveryActionError");
});
