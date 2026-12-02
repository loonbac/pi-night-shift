export class IneligibleRepositoryError extends Error {
  constructor({ repositoryPath, reason, exitCode } = {}) {
    super(`repository is not eligible for autonomous work: ${reason}`);
    this.name = "IneligibleRepositoryError";
    this.repositoryPath = repositoryPath;
    this.reason = reason;
    this.exitCode = exitCode;
  }
}
