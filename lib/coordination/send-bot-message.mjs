import { validateOrchestratorTransport } from "./internal/validate-orchestrator-transport.mjs";
import { AmbiguousPeerError } from "./ambiguous-peer-error.mjs";
import { InvalidBotMessageError } from "./invalid-bot-message-error.mjs";

const PEER_MATCH_FIELDS = ["topic", "subject", "workspace"];

export async function sendBotMessage({ transport, recipientSessionId, recipientTopic, senderSessionId, itemId, message }) {
  validateOrchestratorTransport(transport);
  if (typeof message !== "string" || message.length === 0) {
    throw new InvalidBotMessageError({ field: "message", reason: "message must be a non-empty string" });
  }
  const resolvedRecipientSessionId = await resolveRecipientSessionId({ transport, recipientSessionId, recipientTopic });
  const envelope = {
    kind: "bot-message",
    transport: "orchestrator",
    from: typeof senderSessionId === "string" && senderSessionId.length > 0 ? senderSessionId : null,
    itemId: typeof itemId === "string" && itemId.length > 0 ? itemId : null,
    body: message,
    sentAt: new Date().toISOString(),
  };
  await transport.sendMessage({ recipientSessionId: resolvedRecipientSessionId, message: envelope });
  return { delivered: true, recipientSessionId: resolvedRecipientSessionId, transport: "orchestrator" };
}

async function resolveRecipientSessionId({ transport, recipientSessionId, recipientTopic }) {
  if (typeof recipientSessionId === "string" && recipientSessionId.length > 0) {
    return recipientSessionId;
  }
  if (typeof recipientTopic === "string" && recipientTopic.length > 0) {
    const sessions = await transport.listSessions();
    const peers = Array.isArray(sessions) ? sessions : [];
    const matches = peers.filter(
      (peer) => peer !== null && typeof peer === "object" && PEER_MATCH_FIELDS.some((field) => peer[field] === recipientTopic)
    );
    const matchIds = matches.map((match) => match.sessionId ?? match.id ?? null);
    if (matches.length !== 1) {
      throw new AmbiguousPeerError({ recipientTopic, matchCount: matches.length, matches: matchIds });
    }
    const resolved = matchIds[0];
    if (typeof resolved !== "string" || resolved.length === 0) {
      throw new AmbiguousPeerError({
        recipientTopic,
        matchCount: matches.length,
        matches: matchIds,
        reason: `Recipient topic ${JSON.stringify(recipientTopic)} matched a peer with no session id; cannot address it without asking the human for a UID.`,
      });
    }
    return resolved;
  }
  throw new InvalidBotMessageError({
    field: "recipient",
    reason: "provide recipientSessionId or recipientTopic; resolution never asks the human to pick a UID",
  });
}
