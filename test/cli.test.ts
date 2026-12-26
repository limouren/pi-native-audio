import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import register from "../src/coding-agent/extension.ts";
import { readAudio } from "../src/coding-agent/read-audio.ts";
import { MAX_AUDIO_BYTES } from "../src/core/audio.ts";
import { MAX_CLIPS } from "../src/core/listen.ts";
import { noiseProbe } from "../src/core/probe.ts";

const codex = {
  id: "gpt-6.3-astra", provider: "openai-codex", api: "openai-codex-responses", baseUrl: "https://chatgpt.com/backend-api",
};

function start(cwd: string, flags: Record<string, string | boolean>, reason = "startup", model = codex) {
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
  assert.equal(tools.size, 0);
  emit("session_start", { reason });
  return { tools, ctx, emit };
}

test("CLI only exposes each tool on explicit startup opt-in", () => {
  assert.equal(start(".", {}).tools.size, 0);
  assert.equal(start(".", { "listen-file": "file.wav" }, "fork").tools.size, 0);
  assert.deepEqual([...start(".", { "audio-probe": true }).tools.keys()], ["audio_probe"]);
});

test("CLI rejects conflicting or invalid grants at startup", () => {
  assert.throws(() => start(".", { "listen-file": "a.wav", "listen-files": '["a.wav"]' }), /not both/);
  const tooMany = JSON.stringify(Array(MAX_CLIPS + 1).fill("a.wav"));
  for (const value of ["a.wav,b.wav", '"a.wav"', "[]", '["a.wav", 1]', tooMany]) {
    assert.throws(() => start(".", { "listen-files": value }), /JSON array/);
  }
  assert.throws(() => start(".", { "listen-files": '["a.wav", "../b.wav"]' }), /project-relative/);
});

test("CLI binds one read to an exact path and provider; cancellation clears the snapshot", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = "out/test.wav";
  const { tools, ctx, emit } = start(root, { "listen-file": path });
  assert.deepEqual([...tools.keys()], ["listen"]);
  const listen = tools.get("listen")!;
  assert.equal(listen.exposure, "model-only");
  const call = (path: string | string[]) => listen.execute("call|fc_1", { path }, undefined, undefined, ctx);
  await assert.rejects(call("other.wav"), /approve/);
  await assert.rejects(call([path]), /approve/);
  ctx.model = { ...ctx.model!, provider: "other" };
  await assert.rejects(call(path), /openai-codex/);
  ctx.model = { ...ctx.model, provider: codex.provider };
  await mkdir(join(root, "out"));
  await writeFile(join(root, path), noiseProbe().wav);
  const result = await call(path);
  assert.doesNotMatch(JSON.stringify(result), /base64|UklGR/);
  const part = result.content[0]!;
  assert.equal(part.type, "text");
  const payload = { input: [{ type: "function_call_output", call_id: "call", output: part.text }] };
  await rm(join(root, path));
  await assert.rejects(call(path), /approve/);
  assert.ok(emit("before_provider_request", { payload }));
  emit("agent_end", {});
  assert.equal(emit("before_provider_request", { payload }), undefined);
});

test("CLI permits only one exact ordered batch and forwards the raw PCM sample rate", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const paths = ["./b.pcm", "a.wav"];
  const { tools, ctx, emit } = start(root, { "listen-files": JSON.stringify(paths) });
  const listen = tools.get("listen")!;
  const call = (path: string | string[]) => listen.execute("batch", { path, sampleRate: 24000 }, undefined, undefined, ctx);
  await assert.rejects(call("./b.pcm"), /approve/);
  await assert.rejects(call(["./b.pcm"]), /approve/);
  await assert.rejects(call(["a.wav", "./b.pcm"]), /approve/);
  await assert.rejects(call(["b.pcm", "a.wav"]), /approve/);
  await assert.rejects(call([...paths, "extra.wav"]), /approve/);

  await writeFile(join(root, "b.pcm"), Buffer.alloc(48000));
  await writeFile(join(root, "a.wav"), noiseProbe().wav);
  const result = await call(paths);
  assert.doesNotMatch(JSON.stringify(result), /base64|UklGR/);
  const part = result.content[0]!;
  assert.equal(part.type, "text");
  assert.match(part.text, /PCM: .*24000 Hz.*WAV: .*16000 Hz/);
  const payload = { input: [{ type: "function_call_output", call_id: "batch", output: part.text }] };
  assert.ok(emit("before_provider_request", { payload }));
  emit("agent_end", {});
  await assert.rejects(call(paths), /approve/);
});

test("CLI consumes the whole batch grant even if a file is missing", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await writeFile(join(root, "a.wav"), noiseProbe().wav);
  const path = ["a.wav", "missing.wav"];
  const { tools, ctx } = start(root, { "listen-files": JSON.stringify(path) });
  const call = () => tools.get("listen")!.execute("batch", { path }, undefined, undefined, ctx);
  await assert.rejects(call(), { code: "ENOENT" });
  await assert.rejects(call(), /approve/);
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
  const { tools, ctx, emit } = start(cwd, { "listen-file": path }, "startup", model);
  const call = () => tools.get("listen")!.execute("id", { path }, undefined, undefined, ctx);
  ctx.model = { ...ctx.model!, ...codex };
  await assert.rejects(call(), /Provider changed/);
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
