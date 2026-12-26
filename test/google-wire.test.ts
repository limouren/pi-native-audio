import assert from "node:assert/strict";
import { test } from "node:test";
import type { Api, Model, StreamFunction } from "@earendil-works/pi-ai";
import { stream as generate } from "@earendil-works/pi-ai/api/google-generative-ai";
import { stream as interact } from "@earendil-works/pi-ai/api/google-interactions";
import { stream as vertex } from "@earendil-works/pi-ai/api/google-vertex";
import { GOOGLE_AI_ULTRA_MODELS } from "@earendil-works/pi-ai/providers/google-ai-ultra.models";
import { GOOGLE_VERTEX_MODELS } from "@earendil-works/pi-ai/providers/google-vertex.models";
import { GOOGLE_MODELS } from "@earendil-works/pi-ai/providers/google.models";
import { normalizeContext } from "@earendil-works/pi-ai/utils/transcript";
import { noiseProbe } from "../src/core/probe.ts";
import { AudioQueue } from "../src/core/queue.ts";

function testWire<T extends Api>(model: Model<T>, stream: StreamFunction<T>) {
  test(`${model.api} sends WAV bytes inside the original listen result`, async t => {
    // The Google SDK consults process.env even with an explicit API key.
    t.mock.property(process, "env", {});
    t.mock.method(globalThis, "fetch", () => assert.fail("unexpected network request"));
    const queue = new AudioQueue();
    t.after(() => queue.close());
    const scope = "session/conversation";
    const callId = "call_1";
    const path = "test.wav";
    const { wav } = noiseProbe();
    const data = wav.toString("base64");
    const text = queue.prepare(scope, model, callId, [{ path, bytes: wav }]);
    const context = normalizeContext({ messages: [
      { role: "user", content: "Listen to test.wav", timestamp: 1 },
      {
        role: "assistant", api: model.api, provider: model.provider, model: model.id,
        content: [{ type: "toolCall", id: callId, name: "listen", arguments: { path } }],
        stopReason: "toolUse", timestamp: 2,
        usage: {
          input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      },
      {
        role: "toolResult", toolCallId: callId, toolName: "listen", isError: false,
        content: [{ type: "text", text }], timestamp: 3,
      },
    ] });

    const interactions = model.api === "google-interactions";
    const requests: string[] = [];
    const reply = await stream(model, context, {
      ...(interactions ? { headers: { Authorization: "Bearer offline" } } : { apiKey: "offline" }),
      maxRetries: 0,
      onPayload: payload => queue.attach(scope, model, payload),
      fetch: async (_url, init) => {
        assert.ok(typeof init?.body === "string");
        requests.push(init.body);
        const event = interactions
          ? { event_type: "interaction.completed", interaction: { status: "completed" } }
          : { candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] };
        return new Response(`data: ${JSON.stringify(event)}\n\n`, { headers: { "Content-Type": "text/event-stream" } });
      },
    }).result();
    assert.equal(reply.stopReason, "stop", reply.errorMessage);
    assert.equal(requests.length, 1);
    const body = JSON.parse(requests[0]!);
    if (interactions) {
      // Pi inserts a thought signature step before unsigned calls.
      assert.deepEqual(body.input.map((step: { type: string }) => step.type),
        ["user_input", "thought", "function_call", "function_result"]);
      assert.deepEqual(body.input.at(-1), {
        type: "function_result", call_id: callId, name: "listen",
        result: [{ type: "text", text }, { type: "audio", mime_type: "audio/wav", data }],
      });
    } else {
      assert.deepEqual(body.contents.map((message: { role: string }) => message.role), ["user", "model", "user"]);
      assert.deepEqual(body.contents.at(-1), {
        role: "user",
        parts: [{ functionResponse: {
          id: callId, name: "listen", response: { output: text },
          parts: [{ inlineData: { mimeType: "audio/wav", data } }],
        } }],
      });
    }
  });
}

testWire(GOOGLE_MODELS["gemini-4-carbon"], generate);
testWire(GOOGLE_VERTEX_MODELS["gemini-4-carbon"], vertex);
testWire(GOOGLE_AI_ULTRA_MODELS["gemini-4-carbon"], interact);

test("Gemini attaches only to the selected parallel result and stops on a model switch", t => {
  const queue = new AudioQueue();
  t.after(() => queue.close());
  const model = { ...GOOGLE_MODELS["gemini-3.8-flash"], provider: "roam-uuid" };
  const { wav } = noiseProbe();
  const output = queue.prepare("scope", model, "call", [{ path: "x.wav", bytes: wav }]);
  const call = { id: "call", name: "listen" };
  const sibling = { functionResponse: { id: "other", name: "read", response: { output } } };
  const result = { functionResponse: { ...call, response: { output } } };
  const previous = { role: "model", parts: [{ functionCall: call, thoughtSignature: "signed" }] };
  const reply = { role: "user", parts: [result, sibling] };
  const payload = { model: model.id, contents: [previous, reply] };
  for (const contents of [
    [previous, { ...reply, parts: [result, result] }], [previous, reply, { role: "user", parts: [{ text: "again" }] }],
    [previous, { ...reply, parts: [{ functionResponse: { ...result.functionResponse, name: "read" } }] }],
    [previous, { ...reply, parts: [{ functionResponse: { ...call, response: { output: "old" } } }] }],
  ]) assert.equal(queue.attach("scope", model, { ...payload, contents }), undefined);
  const parts = [{ inlineData: { mimeType: "audio/wav", data: wav.toString("base64") } }];
  const first = queue.attach("scope", model, payload);
  assert.deepEqual(first, { ...payload, contents: [previous, { role: "user", parts: [
    { functionResponse: { ...result.functionResponse, parts } }, sibling,
  ] }] });
  assert.equal(queue.attach("scope", model, first), undefined);
  assert.deepEqual(queue.attach("scope", model, structuredClone(payload)), first);
  assert.doesNotMatch(JSON.stringify(payload), /inlineData/);
  assert.equal(queue.attach("scope", { ...model, id: "gemini-4-carbon" }, payload), undefined);
  assert.equal(queue.attach("scope", model, payload), undefined);
});

test("Interactions preserves raw sample metadata alongside container audio", t => {
  const queue = new AudioQueue();
  t.after(() => queue.close());
  const model = GOOGLE_AI_ULTRA_MODELS["gemini-4-neon"];
  const call = { type: "function_call", id: "id", name: "listen" };
  const bytes = Buffer.from([0, 0, 0, 0]);
  const mp3 = Buffer.from("fffb54c0", "hex");
  const text = queue.prepare("s", model, "id", [{ path: "a.alaw", bytes, sampleRate: 8000 }, { path: "b.mp3", bytes: mp3 }]);
  const step = { type: "function_result", call_id: "id", name: "listen", result: text };
  for (const input of [[call, step, step], [call, { ...step, is_error: true }], [call, step, { type: "user_input" }]]) {
    assert.equal(queue.attach("s", model, { input }), undefined);
  }
  const result = [{ type: "text", text },
    { type: "audio", mime_type: "audio/alaw", data: bytes.toString("base64"), sample_rate: 8000, channels: 1 },
    { type: "audio", mime_type: "audio/mp3", data: mp3.toString("base64") }];
  assert.deepEqual(queue.attach("s", model, { input: [call, step] }), { input: [call, { ...step, result }] });
});
