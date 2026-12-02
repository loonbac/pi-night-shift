export class RecordNotFoundError extends Error {
  constructor({ queueDir, id }) {
    super(`No record file for id ${JSON.stringify(id)} in ${JSON.stringify(queueDir)}`);
    this.name = "RecordNotFoundError";
    this.id = id;
    this.queueDir = queueDir;
  }
}
