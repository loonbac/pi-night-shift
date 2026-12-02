import { validateOrchestratorTransport } from "./internal/validate-orchestrator-transport.mjs";
import { UnsupportedTransportError } from "./unsupported-transport-error.mjs";
import { InvalidBotMessageError } from "./invalid-bot-message-error.mjs";

export async function consultBot({ transport, recipientSessionId, question }) {
  validateOrchestratorTransport(transport);
  if (typeof transport.consult !== "function") {
    throw new UnsupportedTransportError({
      kind: transport.kind,
      reason: "transport has no consult backed by orchestrator_consult",
    });
  }
  if (typeof recipientSessionId !== "string" || recipientSessionId.length === 0) {
    throw new InvalidBotMessageError({ field: "recipientSessionId", reason: "recipientSessionId must be a non-empty string" });
  }
  if (typeof question !== "string" || question.length === 0) {
    throw new InvalidBotMessageError({ field: "question", reason: "question must be a non-empty string" });
  }
  return transport.consult({ recipientSessionId, question });
}
