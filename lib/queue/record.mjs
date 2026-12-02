export const States = {
  QUEUED: "queued",
  CLAIMED: "claimed",
  WORKING: "working",
  BLOCKED: "blocked",
  REVIEW: "review",
  FAILED: "failed",
  DONE: "done",
};

export function transition(record, event) {
  const { state } = record;

  switch (state) {
    case States.QUEUED:
      if (event === "CLAIM") return { ...record, state: States.CLAIMED };
      break;
    case States.CLAIMED:
      if (event === "START") return { ...record, state: States.WORKING };
      if (event === "FAIL") return { ...record, state: States.FAILED };
      break;
    case States.WORKING:
      if (event === "BLOCK") return { ...record, state: States.BLOCKED };
      if (event === "COMPLETE") return { ...record, state: States.REVIEW };
      if (event === "FAIL") return { ...record, state: States.FAILED };
      break;
    case States.BLOCKED:
      if (event === "UNBLOCK") return { ...record, state: States.WORKING };
      if (event === "FAIL") return { ...record, state: States.FAILED };
      break;
    case States.REVIEW:
      if (event === "APPROVE") return { ...record, state: States.DONE };
      if (event === "REJECT") return { ...record, state: States.WORKING };
      break;
    case States.FAILED:
    case States.DONE:
      // Terminal states
      break;
  }
  throw new Error(`Illegal transition: ${state} -> ${event}`);
}
