/**
 * Builds the autonomous ODD Step 3 prompt block for before_agent_start injection.
 * 
 * This function returns a concise Markdown section that instructs the primary session
 * on ODD Step 3 behavior when autonomous mode is enabled.
 * 
 * @returns {string} A pure, deterministic Markdown section for system prompt injection
 */
export function buildAutonomousOddPrompt() {
  return `
## Autonomous ODD Step 3

**Decision-making autonomy enabled.**

- **Never interrupt mid-task** for reversible design, architecture, naming, or implementation decisions. Choose the best reversible option, execute until done, and record what was decided, why, and rejected alternatives in the feature doc's ## Log section (or in the closing summary if no feature doc exists).

- **Only interrupt mid-task** for:
  - **request_secret** (credentials)
  - Provider-owned consent (**allowCustomResponse: false**)
  - An unrecoverable/irreversible blocker with no safe reversible path

- **At task close:** Present a clear summary of reversible decisions taken (so the user can approve or request changes) and any pending irreversible actions.

- **Anti-loop exit condition:** Never retry the same failing approach in a loop. After bounded attempts without a new hypothesis, stop, mark the item blocked, and escalate clearly with the blocker.
`;
}
