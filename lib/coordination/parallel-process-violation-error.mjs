export class ParallelProcessViolationError extends Error {
  constructor({ violations }) {
    super(
      `Parallel process system detected (S22); the runner must stay on ODD's native topology. Violations: ${violations
        .map((violation, index) => `${index + 1}. ${violation}`)
        .join(" ")}`
    );
    this.name = "ParallelProcessViolationError";
    this.violations = Object.freeze([...violations]);
  }
}
