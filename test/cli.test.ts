import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import register from "../src/coding-agent/extension.ts";
import { readAudio } from "../src/coding-agent/read-audio.ts";
import { MAX_AUDIO_BYTES } from "../src/core/audio.ts";
import { noiseProbe } from "../src/core/probe.ts";

const codex = {
  id: "gpt-6.3-astra", provider: "openai-codex", api: "openai-codex-responses", baseUrl: "https://chatgpt.com/backend-api",
};

function start(cwd: string, flags: Record<string, string | boolean> = {}, reason = "startup", model = codex) {
  const ctx = { cwd, model, sessionManager: { getSessionId: () => "test" } } as ExtensionToolContext;
  const tools = new Map<string, ToolDefinition>();
  const events = new Map<string, (event: object, context: ExtensionToolContext) => unknown>();
  register({
    registerFlag() {},
    getFlag(name: string) { return flags[name]; },
    registerTool(tool: ToolDefinition) { tools.set(tool.name, tool); },
    on(name: string, handler: (event: object, context: ExtensionToolContext) => unknown) {
      events.set(name, handler);
      return () => events.delete(name);
    },
  } as unknown as ExtensionAPI);
  const emit = (name: string, data: object) => events.get(name)!(data, ctx);
  emit("session_start", { reason });
  return { tools, ctx, emit };
}

test("CLI registers listen by default and audio_probe only on startup opt-in", () => {
  assert.deepEqual([...start(".").tools.keys()], ["listen"]);
  assert.deepEqual([...start(".", { "audio-probe": true }, "fork").tools.keys()], ["listen"]);
  assert.deepEqual([...start(".", { "audio-probe": true }).tools.keys()], ["listen", "audio_probe"]);
});

test("CLI attaches prepared audio across turns and clears on agent_end", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = "out/test.wav";
  const { tools, ctx, emit } = start(root);
  const listen = tools.get("listen")!;
  assert.equal(listen.exposure, "model-only");
  const call = (id: string, p: string | string[]) => listen.execute(id, { path: p }, undefined, undefined, ctx);

  ctx.model = { ...ctx.model!, provider: "other" };
  await assert.rejects(call("call|fc_1", path), /openai-codex/);
  ctx.model = { ...ctx.model, provider: codex.provider };

  await mkdir(join(root, "out"));
  await writeFile(join(root, path), noiseProbe().wav);
  const result = await call("call|fc_1", path);
  assert.doesNotMatch(JSON.stringify(result), /base64|UklGR/);
  const part = result.content[0]!;
  assert.equal(part.type, "text");
  const payload = { input: [{ type: "function_call_output", call_id: "call", output: part.text }] };
  assert.ok(emit("before_provider_request", { payload }));
  emit("agent_end", {});
  assert.equal(emit("before_provider_request", { payload }), undefined);

  // A subsequent turn can listen again.
  const second = await call("call2|fc_2", path);
  const part2 = second.content[0]!;
  assert.equal(part2.type, "text");
  const payload2 = { input: [{ type: "function_call_output", call_id: "call2", output: part2.text }] };
  assert.ok(emit("before_provider_request", { payload: payload2 }));
  emit("agent_end", {});
});

test("CLI handles ordered batches and forwards the raw PCM sample rate", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const paths = ["./b.pcm", "a.wav"];
  const { tools, ctx, emit } = start(root);
  const listen = tools.get("listen")!;
  await writeFile(join(root, "b.pcm"), Buffer.alloc(48000));
  await writeFile(join(root, "a.wav"), noiseProbe().wav);
  const result = await listen.execute("batch", { path: paths, sampleRate: 24000 }, undefined, undefined, ctx);
  assert.doesNotMatch(JSON.stringify(result), /base64|UklGR/);
  const part = result.content[0]!;
  assert.equal(part.type, "text");
  assert.match(part.text, /PCM: .*24000 Hz.*WAV: .*16000 Hz/);
  const payload = { input: [{ type: "function_call_output", call_id: "batch", output: part.text }] };
  assert.ok(emit("before_provider_request", { payload }));
  emit("agent_end", {});
});

test("CLI rejects links, devices, directories and oversized files before reading", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, "project");
  await mkdir(project);
  await writeFile(join(root, "outside.wav"), noiseProbe().wav);
  await symlink("..", join(project, "parent"));
  await symlink("../outside.wav", join(project, "link.wav"));
  await assert.rejects(readAudio(project, "../outside.wav"), /project-relative/);
  await assert.rejects(readAudio(project, "parent/outside.wav"), /symlink/);
  await assert.rejects(readAudio(project, "link.wav"), /regular file/);
  await assert.rejects(readAudio("/dev", "null"), /regular file/);
  await assert.rejects(readAudio(root, "project"), /regular file/);
  await assert.rejects(readAudio(root, "outside.wav", 32), /32 bytes/);
  await truncate(join(root, "outside.wav"), MAX_AUDIO_BYTES + 1);
  await assert.rejects(readAudio(root, "outside.wav"), /exceeds/);
});

test("CLI rejects indirect Gemini gateways before reading and accepts a direct Google route", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const path = "clip.wav";
  const model = { id: "gemini-4-carbon", provider: "google", api: "google-generative-ai",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta" };
  const { tools, ctx, emit } = start(cwd, {}, "startup", model);
  const call = () => tools.get("listen")!.execute("id", { path }, undefined, undefined, ctx);
  for (const override of [{ provider: "radius" }, { api: "pi-messages" }, { id: "gemini-2.5-flash" },
    { baseUrl: "https://example.com/v1beta" }, { provider: "antigravity-acp" }]) {
    ctx.model = { ...ctx.model!, ...model, ...override };
    await assert.rejects(call(), /direct Google/);
  }
  ctx.model = { ...ctx.model!, ...model };
  await writeFile(join(cwd, path), noiseProbe().wav);
  const part = (await call()).content[0]!;
  assert.equal(part.type, "text");
  const ref = { name: "listen", id: "id" };
  const contents = [{ role: "model", parts: [{ functionCall: ref }] },
    { role: "user", parts: [{ functionResponse: { ...ref, response: { output: part.text } } }] }];
  assert.match(JSON.stringify(emit("before_provider_request", { payload: { contents } })), /inlineData/);
  emit("agent_end", {});
});
