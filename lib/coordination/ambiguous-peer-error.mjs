export class AmbiguousPeerError extends Error {
  constructor({ recipientTopic, matchCount, matches, reason }) {
    super(
      reason ??
        `Recipient topic ${JSON.stringify(recipientTopic)} matched ${matchCount} peer session(s) ${JSON.stringify(matches)}; expected exactly 1. The human is never asked to pick a UID.`
    );
    this.name = "AmbiguousPeerError";
    this.recipientTopic = recipientTopic;
    this.matchCount = matchCount;
    this.matches = Object.freeze([...matches]);
  }
}
