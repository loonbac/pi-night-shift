export class HumanConsentRequiredError extends Error {
  constructor({ gateKind, detail }) {
    super(
      `Human gate ${JSON.stringify(gateKind)} must be answered by the human, never auto-answered by the runner (S15): ${detail}`
    );
    this.name = "HumanConsentRequiredError";
    this.gateKind = gateKind;
    this.detail = detail;
  }
}
