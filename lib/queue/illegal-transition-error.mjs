export class IllegalTransitionError extends Error {
  constructor({ fromState, event, recordId }) {
    super(
      `Illegal transition: state ${JSON.stringify(fromState)} does not allow event ${JSON.stringify(event)} (record ${JSON.stringify(recordId)})`
    );
    this.name = "IllegalTransitionError";
    this.fromState = fromState;
    this.event = event;
    this.recordId = recordId;
  }
}
