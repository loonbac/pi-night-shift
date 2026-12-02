import { ForbiddenDeliveryActionError } from "./forbidden-delivery-action-error.mjs";

const FORCE_FLAGS = new Set(["--force", "-f", "--force-with-lease"]);
const DEFAULT_BRANCH_REF = /^(?:refs\/heads\/)?(?:[^/]+\/)?(?:main|master)$/;

function normalizeCommand(command, args) {
  let cmd = String(command ?? "");
  let argList = Array.isArray(args) ? args.map((a) => String(a)) : [];
  if (/\s/.test(cmd)) {
    const parts = cmd.split(/\s+/).filter((p) => p.length > 0);
    cmd = parts[0] ?? "";
    argList = [...parts.slice(1), ...argList];
  }
  return { cmd: cmd.split("/").pop().toLowerCase(), args: argList };
}

// For `git -C <path> <sub> ...` the subcommand is the first non-flag arg after
// the leading `-C <path>` pairs.
function gitSubcommandIndex(args) {
  let i = 0;
  while (i < args.length && args[i].startsWith("-")) {
    if (args[i] === "-C" || args[i] === "--git-dir" || args[i] === "--work-tree") {
      i += 2;
    } else {
      i += 1;
    }
  }
  return i;
}

export function assertSafeDeliveryCommand(command, args = []) {
  const { cmd, args: argList } = normalizeCommand(command, args);
  const fail = (action, reason) => {
    throw new ForbiddenDeliveryActionError({ action, reason, command: cmd, args: argList });
  };

  if (cmd === "gh") {
    if (argList[0] === "pr" && argList.includes("merge")) {
      fail("merge", "gh pr merge merges a PR; merging is a human decision (S12)");
    }
    if (argList[0] === "release") {
      fail("release", "gh release creates a release; releasing is a human decision (S12)");
    }
    if (argList[0] === "issue" && argList.includes("close")) {
      fail("close-issue", "gh issue close closes an issue; closing issues is a human decision (S12)");
    }
  } else if (cmd === "git") {
    const subIndex = gitSubcommandIndex(argList);
    const sub = (argList[subIndex] ?? "").toLowerCase();
    if (sub === "merge") {
      fail("merge", "git merge merges into a branch; merging is a human decision (S12)");
    }
    if (sub === "push") {
      const pushArgs = argList.slice(subIndex + 1);
      if (pushArgs.some((a) => FORCE_FLAGS.has(a) || a.startsWith("--force-with-lease"))) {
        fail("force-push", "force-push is irreversible on shared branches and stays a human decision (S12/S21)");
      }
      if (pushArgs.some((a) => DEFAULT_BRANCH_REF.test(a))) {
        fail("push-default-branch", "direct push to a default branch (main/master) is refused; delivery pushes only the item branch (S11/S21)");
      }
      for (const arg of pushArgs) {
        if (arg === "--delete" || arg === "-d") {
          fail("delete-branch", "deleting branches is a human decision (S12)");
        }
        if (arg.startsWith("+")) {
          fail("force-push", "force-push refspecs are irreversible on shared branches and stays a human decision (S12/S21)");
        }
        if (arg.startsWith(":")) {
          fail("delete-branch", "deleting branches is a human decision (S12)");
        }
        if (arg.includes(":")) {
          const [src, dst] = arg.split(":");
          if (DEFAULT_BRANCH_REF.test(dst)) {
            fail("push-default-branch", "direct push to a default branch destination (main/master) is refused; delivery pushes only the item branch (S11/S21)");
          }
        }
      }
    }
  } else if (cmd === "npm" || cmd === "pnpm" || cmd === "yarn") {
    if (argList[0] === "publish") {
      fail("publish", "npm publish releases a package; releasing is a human decision (S12)");
    }
    if (argList[0] === "run" && argList.slice(1).some((s) => /(^|\/)deploy/.test(s))) {
      fail("deploy", "deploy scripts are human decisions (S12)");
    }
  }

  if (cmd.includes("deploy")) {
    fail("deploy", "deploy commands are human decisions (S12)");
  }
  if (argList.some((a) => /^deploy(\.(sh|bash|py|js|mjs))?$/.test(a))) {
    fail("deploy", "deploy scripts are human decisions (S12)");
  }

  return true;
}
