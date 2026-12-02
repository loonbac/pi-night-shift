import { ORCHESTRATOR_TRANSPORT_TOOLS } from "./orchestrator-transport-tools.mjs";

export class UnsupportedTransportError extends Error {
  constructor({ kind, reason }) {
    const kindLabel = kind !== undefined ? ` kind ${JSON.stringify(kind)}` : "";
    super(
      `Unsupported transport${kindLabel}: ${reason}. Cross-bot messages must go through the existing orchestrator session transport only (${ORCHESTRATOR_TRANSPORT_TOOLS.join(", ")}); ad-hoc channels are a defect (S14).`
    );
    this.name = "UnsupportedTransportError";
    this.kind = kind;
    this.reason = reason;
  }
}
