export class RecordAlreadyClaimedError extends Error {
  constructor({ id, state = null, ownerSessionId = null }) {
    super(
      `Record ${JSON.stringify(id)} is already claimed or locked (state: ${JSON.stringify(state)}, owner: ${JSON.stringify(ownerSessionId)})`
    );
    this.name = "RecordAlreadyClaimedError";
    this.id = id;
    this.state = state;
    this.ownerSessionId = ownerSessionId;
  }
}
