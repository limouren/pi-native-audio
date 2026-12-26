import assert from "node:assert/strict";
import { test } from "node:test";
import { loadClips, placeholder } from "../src/core/listen.ts";
import { noiseProbe } from "../src/core/probe.ts";
import { audioRoute } from "../src/core/provider.ts";
import { AudioQueue } from "../src/core/queue.ts";

const model = {
  id: "gpt-6.3-astra", api: "openai-codex-responses", baseUrl: "https://chatgpt.com/backend-api", provider: "openai-codex",
};
const scope = "session/conversation";
const call = { type: "function_call", name: "listen", call_id: "selected", id: "fc_1" };

function prepare(queue: AudioQueue, provider = model.provider) {
  const { wav } = noiseProbe();
  const output = queue.prepare(scope, { ...model, provider }, "selected|fc_1", [{ path: "probe.wav", bytes: wav }]);
  const result = { type: "function_call_output", call_id: "selected", output };
  return { wav, result, payload: { model: model.id, input: [call, result] } };
}

test("preserve siblings, text and snapshot on retries without changing the original request", () => {
  const queue = new AudioQueue();
  const { wav, result } = prepare(queue);
  const audio = { type: "input_audio", audio_url: `data:audio/wav;base64,${wav.toString("base64")}` };
  wav.fill(0);
  const note = { role: "user", content: result.output };
  const other = { type: "function_call_output", call_id: "other", output: result.output };
  const config = { type: "configuration_update", reasoning: { effort: "low" } };
  const payload = { model: model.id, input: [note, call, result, other, config], stream: true };
  const original = structuredClone(payload);
  const changed = queue.attach(scope, model, payload);
  const output = [{ type: "input_text", text: result.output }, audio];
  assert.deepEqual(changed, { ...payload, input: [note, call, { ...result, output }, other, config] });
  assert.deepEqual(queue.attach(scope, model, structuredClone(original)), changed);
  assert.equal(queue.attach(scope, model, changed), undefined);
  assert.equal(queue.attach(scope, model, { ...payload, input: [call, result] }), undefined);
  assert.deepEqual(payload, original);
  assert.match(result.output, /Prepared WAV: 4\.00 s, 16000 Hz, mono/);
  assert.ok(result.output.includes(placeholder));
  assert.doesNotMatch(JSON.stringify({ queue, original }), /data:audio|base64|UklGR/);
  queue.close();
});

test("reject ambiguous, stale or forged results, and existing audio", () => {
  const queue = new AudioQueue();
  const { result, payload } = prepare(queue);
  const other = { ...result, call_id: "other" };
  const note = { role: "user", content: result.output };
  for (const input of [
    [note, other], [call, result, result], [call, call, result], [call, result, note],
    [{ ...call, name: "read" }, result], [{ ...call, id: "fc_other" }, result], [call, { ...result, output: placeholder }],
    [call, { ...result, type: "custom_tool_call_output" }],
    [{ role: "user", content: [{ type: "input_audio" }] }, call, result],
    [call, result, { ...other, output: [{ type: "input_audio" }] }],
  ]) assert.equal(queue.attach(scope, model, { input }), undefined);
  assert.equal(queue.attach(scope, model, { ...payload, model: "another" }), undefined);
  queue.close();
});

test("require the exact Codex route and retain no snapshot after provider changes", () => {
  const standard = { ...model, api: "openai-responses", baseUrl: "https://api.openai.com/v1" };
  assert.equal(audioRoute(model), "openai-codex");
  assert.equal(audioRoute(standard), undefined);
  const provider = "roam-provider-id";
  const active = { ...model, provider };
  for (const switched of [
    undefined, model, { ...active, id: "another-model" }, { ...active, api: "openai-responses" },
    { ...active, baseUrl: "https://example.com/backend-api" }, { ...standard, provider },
  ]) {
    const queue = new AudioQueue();
    const { payload } = prepare(queue, provider);
    assert.equal(queue.attach(scope, switched, payload), undefined);
    assert.equal(queue.attach(scope, active, payload), undefined);
  }
});

test("scope snapshots to a single preparation, even when call IDs are reused", () => {
  const queue = new AudioQueue();
  assert.throws(() => queue.prepare(scope, model, "id", [{ path: "bad.wav", bytes: new Uint8Array() }]), /empty/);
  assert.throws(() => queue.prepare(scope, model, "selected|fc_1/nested", []), /direct/);
  const first = prepare(queue);
  assert.throws(() => queue.prepare(scope, model, "second", [{ path: "two.wav", bytes: first.wav }]), /one listen/);
  assert.equal(queue.attach("other", model, first.payload), undefined);
  assert.equal(new AudioQueue().attach(scope, model, first.payload), undefined);
  assert.ok(queue.attach(scope, model, first.payload));
  queue.clear(scope);
  assert.equal(queue.attach(scope, model, first.payload), undefined);
  const next = prepare(queue);
  assert.equal(queue.attach(scope, model, first.payload), undefined);
  assert.ok(queue.attach(scope, model, next.payload));
  queue.close();
  assert.equal(queue.attach(scope, model, next.payload), undefined);
  assert.throws(() => prepare(queue), /disabled/);
});

test("expire even if dispatch or a retry runs before the timer callback", t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const queue = new AudioQueue();
  const { payload } = prepare(queue);
  t.mock.timers.setTime(Date.now() + 60_000);
  assert.equal(queue.attach(scope, model, payload), undefined);
  const next = prepare(queue);
  t.mock.timers.tick(60_000);
  assert.equal(queue.attach(scope, model, next.payload), undefined);
});

test("preserve clip order and raw PCM rate without adding metadata to containers", async () => {
  const queue = new AudioQueue();
  const { wav } = noiseProbe();
  const raw = wav.subarray(44);
  const clips = await loadClips("openai-codex", ["first.pcm", "second.wav"], 16000, async path => path === "first.pcm" ? raw : wav);
  const output = queue.prepare(scope, model, "selected", clips);
  const result = { type: "function_call_output", call_id: "selected", output };
  const payload = { input: [call, result] };
  const audio = [
    { type: "input_audio", audio_url: `data:audio/pcm;base64,${raw.toString("base64")}`, format: { type: "audio/pcm", sample_rate: 16000 } },
    { type: "input_audio", audio_url: `data:audio/wav;base64,${wav.toString("base64")}` },
  ];
  assert.deepEqual(queue.attach(scope, model, payload), {
    input: [call, { ...result, output: [{ type: "input_text", text: output }, ...audio] }],
  });
  queue.close();
});

test("reject invalid batches and missing PCM rates before opening any file", async () => {
  const read = async () => assert.fail("unexpected read");
  await assert.rejects(loadClips("openai-codex", ["test.wav", "../other.mp3"], undefined, read), /relative/);
  await assert.rejects(loadClips("openai-codex", ["test.wav", "unknown.txt"], undefined, read), /Unsupported/);
  await assert.rejects(loadClips("openai-codex", "raw.pcm", undefined, read), /sampleRate/);
  await assert.rejects(loadClips("openai-codex", "clip.ogg", 8000, read), /PCM/);
});

test("apply model-specific file limits and reject incompatible formats before reading", async () => {
  const read = async () => assert.fail("unexpected read");
  await assert.rejects(loadClips("openai-codex", "clip.flac", undefined, read), /Astra/);
  await assert.rejects(loadClips("google", "clip.pcm", 16000, read), /WAV/);
  await assert.rejects(loadClips("google-vertex", "clip.aac", undefined, read), /Vertex/);
  const raw = { path: "clip.pcm", sampleRate: 8000, bytes: new Uint8Array(1200 * 16000 + 2) };
  assert.throws(() => new AudioQueue().prepare(scope, model, "id", [raw]), /20 minutes/);
});
