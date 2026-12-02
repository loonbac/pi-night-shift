import test from "node:test";
import assert from "node:assert/strict";
import { sendBotMessage } from "./send-bot-message.mjs";
import { UnsupportedTransportError } from "./unsupported-transport-error.mjs";
import { AmbiguousPeerError } from "./ambiguous-peer-error.mjs";
import { InvalidBotMessageError } from "./invalid-bot-message-error.mjs";

function makeOrchestratorTransport({ sessions = [], sent = [] } = {}) {
  return {
    kind: "orchestrator",
    tools: ["orchestrator_list", "orchestrator_consult", "orchestrator_send_message"],
    listSessions: async () => sessions,
    sendMessage: async (payload) => {
      sent.push(payload);
      return { ok: true };
    },
    consult: async () => ({ answer: "ok" }),
  };
}

test("direct send via orchestrator transport delivers a structured envelope and returns the delivery receipt", async () => {
  const sent = [];
  const transport = makeOrchestratorTransport({ sent });
  const receipt = await sendBotMessage({
    transport,
    recipientSessionId: "session-b",
    senderSessionId: "session-a",
    itemId: "T7",
    message: "hola",
  });
  assert.deepEqual(receipt, { delivered: true, recipientSessionId: "session-b", transport: "orchestrator" });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].recipientSessionId, "session-b");
  const envelope = sent[0].message;
  assert.equal(envelope.kind, "bot-message");
  assert.equal(envelope.transport, "orchestrator");
  assert.equal(envelope.from, "session-a");
  assert.equal(envelope.itemId, "T7");
  assert.equal(envelope.body, "hola");
  assert.equal(typeof envelope.sentAt, "string");
});

test("resolves the recipient by topic through listSessions matching topic/subject/workspace", async () => {
  const sessions = [
    { sessionId: "s-1", topic: "repo-alpha" },
    { sessionId: "s-2", subject: "repo-beta" },
    { sessionId: "s-3", workspace: "/repo/gamma" },
  ];
  for (const [topic, expectedId] of [["repo-alpha", "s-1"], ["repo-beta", "s-2"], ["/repo/gamma", "s-3"]]) {
    const sent = [];
    const transport = makeOrchestratorTransport({ sessions, sent });
    const receipt = await sendBotMessage({ transport, recipientTopic: topic, message: "ping" });
    assert.equal(receipt.delivered, true);
    assert.equal(receipt.transport, "orchestrator");
    assert.equal(receipt.recipientSessionId, expectedId);
    assert.equal(sent[0].recipientSessionId, expectedId);
  }
});

test("0 matching peers throws AmbiguousPeerError and sends nothing", async () => {
  const sent = [];
  const transport = makeOrchestratorTransport({ sessions: [{ sessionId: "s-1", topic: "other" }], sent });
  await assert.rejects(
    () => sendBotMessage({ transport, recipientTopic: "repo-x", message: "ping" }),
    (err) => {
      assert.ok(err instanceof AmbiguousPeerError);
      assert.equal(err.name, "AmbiguousPeerError");
      assert.equal(err.recipientTopic, "repo-x");
      assert.equal(err.matchCount, 0);
      return true;
    }
  );
  assert.equal(sent.length, 0);
});

test("more than one matching peer throws AmbiguousPeerError listing the matches and sends nothing", async () => {
  const sent = [];
  const sessions = [
    { sessionId: "s-1", topic: "repo-x" },
    { sessionId: "s-2", workspace: "repo-x" },
  ];
  const transport = makeOrchestratorTransport({ sessions, sent });
  await assert.rejects(
    () => sendBotMessage({ transport, recipientTopic: "repo-x", message: "ping" }),
    (err) => {
      assert.ok(err instanceof AmbiguousPeerError);
      assert.equal(err.matchCount, 2);
      assert.deepEqual([...err.matches].sort(), ["s-1", "s-2"]);
      return true;
    }
  );
  assert.equal(sent.length, 0);
});

test("ad-hoc transports are rejected with UnsupportedTransportError and never send", async () => {
  const adHoc = [
    { kind: "http", listSessions: async () => [], sendMessage: async () => ({}) },
    { kind: "socket", listSessions: async () => [], sendMessage: async () => ({}) },
    { kind: "file", listSessions: async () => [], sendMessage: async () => ({}) },
    { listSessions: async () => [], sendMessage: async () => ({}) },
    { kind: "orchestrator", listSessions: async () => [] },
    { kind: "orchestrator", sendMessage: async () => ({}) },
    null,
    "orchestrator",
  ];
  for (const transport of adHoc) {
    let called = false;
    const wrapped = transport !== null && typeof transport === "object" && typeof transport.sendMessage === "function"
      ? { ...transport, sendMessage: async () => { called = true; return {}; } }
      : transport;
    await assert.rejects(
      () => sendBotMessage({ transport: wrapped, recipientSessionId: "s-1", message: "ping" }),
      (err) => err instanceof UnsupportedTransportError && err.name === "UnsupportedTransportError"
    );
    assert.equal(called, false);
  }
});

test("a transport claiming tools outside the orchestrator set is rejected", async () => {
  const transport = {
    kind: "orchestrator",
    tools: ["orchestrator_send_message", "webhook"],
    listSessions: async () => [],
    sendMessage: async () => ({}),
  };
  await assert.rejects(
    () => sendBotMessage({ transport, recipientSessionId: "s-1", message: "ping" }),
    (err) => err instanceof UnsupportedTransportError
  );
});

test("missing both recipientSessionId and recipientTopic fails without asking the human", async () => {
  const sent = [];
  const transport = makeOrchestratorTransport({ sent });
  await assert.rejects(
    () => sendBotMessage({ transport, message: "ping" }),
    (err) => err instanceof InvalidBotMessageError && err.field === "recipient"
  );
  assert.equal(sent.length, 0);
});

test("empty or non-string message is rejected before sending", async () => {
  const sent = [];
  const transport = makeOrchestratorTransport({ sent });
  for (const message of ["", 42, null, undefined]) {
    await assert.rejects(
      () => sendBotMessage({ transport, recipientSessionId: "s-1", message }),
      (err) => err instanceof InvalidBotMessageError && err.field === "message"
    );
  }
  assert.equal(sent.length, 0);
});
