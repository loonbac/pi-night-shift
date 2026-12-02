export class RecordAlreadyExistsError extends Error {
  constructor({ queueDir, id }) {
    super(`A record already exists for id ${JSON.stringify(id)} in ${JSON.stringify(queueDir)}`);
    this.name = "RecordAlreadyExistsError";
    this.id = id;
    this.queueDir = queueDir;
  }
}
