export class RecordLockedError extends Error {
  constructor({ id, lockPath }) {
    super(`Record ${JSON.stringify(id)} is locked by another runner (${lockPath})`);
    this.name = "RecordLockedError";
    this.id = id;
    this.lockPath = lockPath;
  }
}
