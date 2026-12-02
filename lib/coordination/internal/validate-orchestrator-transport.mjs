import { ORCHESTRATOR_TRANSPORT_TOOLS } from "../orchestrator-transport-tools.mjs";
import { UnsupportedTransportError } from "../unsupported-transport-error.mjs";

function sameTools(claimed) {
  return (
    Array.isArray(claimed) &&
    claimed.length === ORCHESTRATOR_TRANSPORT_TOOLS.length &&
    claimed.every((tool, index) => tool === ORCHESTRATOR_TRANSPORT_TOOLS[index])
  );
}

export function validateOrchestratorTransport(transport) {
  if (transport === null || typeof transport !== "object") {
    throw new UnsupportedTransportError({
      kind: transport === null ? null : typeof transport,
      reason: "transport must be an object implementing the orchestrator transport contract",
    });
  }
  if (transport.kind !== "orchestrator") {
    throw new UnsupportedTransportError({
      kind: transport.kind,
      reason: `ad-hoc channel rejected; only kind "orchestrator" is allowed`,
    });
  }
  if (typeof transport.sendMessage !== "function") {
    throw new UnsupportedTransportError({
      kind: transport.kind,
      reason: 'missing sendMessage (orchestrator_send_message)',
    });
  }
  if (typeof transport.listSessions !== "function") {
    throw new UnsupportedTransportError({
      kind: transport.kind,
      reason: "missing listSessions (orchestrator_list)",
    });
  }
  if (transport.consult !== undefined && typeof transport.consult !== "function") {
    throw new UnsupportedTransportError({
      kind: transport.kind,
      reason: "consult, when present, must be a function backed by orchestrator_consult",
    });
  }
  if (transport.tools !== undefined && !sameTools(transport.tools)) {
    throw new UnsupportedTransportError({
      kind: transport.kind,
      reason: `claimed tools ${JSON.stringify(transport.tools)} are not exactly the orchestrator tool set`,
    });
  }
  return transport;
}
