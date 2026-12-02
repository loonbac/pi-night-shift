import test from "node:test";
import assert from "node:assert/strict";
import { consultBot } from "./consult-bot.mjs";
import { UnsupportedTransportError } from "./unsupported-transport-error.mjs";
import { InvalidBotMessageError } from "./invalid-bot-message-error.mjs";

test("consult happy path goes through transport.consult (orchestrator_consult) with recipient and question", async () => {
  const calls = [];
  const transport = {
    kind: "orchestrator",
    tools: ["orchestrator_list", "orchestrator_consult", "orchestrator_send_message"],
    listSessions: async () => [],
    sendMessage: async () => ({}),
    consult: async (payload) => {
      calls.push(payload);
      return { answer: "42" };
    },
  };
  const result = await consultBot({ transport, recipientSessionId: "s-2", question: "which branch?" });
  assert.deepEqual(result, { answer: "42" });
  assert.deepEqual(calls, [{ recipientSessionId: "s-2", question: "which branch?" }]);
});

test("consult rejects ad-hoc transports and orchestrator transports without consult", async () => {
  const transports = [
    { kind: "http", listSessions: async () => [], sendMessage: async () => ({}), consult: async () => ({}) },
    { listSessions: async () => [], sendMessage: async () => ({}), consult: async () => ({}) },
    { kind: "orchestrator", listSessions: async () => [], sendMessage: async () => ({}) },
    { kind: "orchestrator", sendMessage: async () => ({}), consult: async () => ({}) },
    null,
  ];
  for (const transport of transports) {
    await assert.rejects(
      () => consultBot({ transport, recipientSessionId: "s-2", question: "q" }),
      (err) => err instanceof UnsupportedTransportError && err.name === "UnsupportedTransportError"
    );
  }
});

test("consult validates recipientSessionId and question", async () => {
  const transport = {
    kind: "orchestrator",
    listSessions: async () => [],
    sendMessage: async () => ({}),
    consult: async () => ({}),
  };
  await assert.rejects(
    () => consultBot({ transport, recipientSessionId: "", question: "q" }),
    (err) => err instanceof InvalidBotMessageError && err.field === "recipientSessionId"
  );
  await assert.rejects(
    () => consultBot({ transport, recipientSessionId: "s-2", question: "" }),
    (err) => err instanceof InvalidBotMessageError && err.field === "question"
  );
});
