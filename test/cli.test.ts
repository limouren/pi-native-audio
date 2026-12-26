import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { ExtensionAPI, ExtensionToolContext, ToolDefinition } from "@earendil-works/pi-coding-agent";
import register from "../src/coding-agent/extension.ts";
import { readWav } from "../src/coding-agent/read-wav.ts";
import { noiseProbe } from "../src/core/probe.ts";
import { MAX_WAV_BYTES } from "../src/core/wav.ts";

const codex = {
  id: "gpt-6.3-astra", provider: "openai-codex", api: "openai-codex-responses", baseUrl: "https://chatgpt.com/backend-api",
};

function start(cwd: string, flags: Record<string, string | boolean>, reason = "startup") {
  const ctx = { cwd, model: codex, sessionManager: { getSessionId: () => "test" } } as ExtensionToolContext;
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

test("CLI binds one read to an exact path and provider; cancellation clears the snapshot", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = "out/test.wav";
  const { tools, ctx, emit } = start(root, { "listen-file": path });
  assert.deepEqual([...tools.keys()], ["listen"]);
  const listen = tools.get("listen")!;
  assert.equal(listen.exposure, "model-only");
  const call = (path: string) => listen.execute("call|fc_1", { path }, undefined, undefined, ctx);
  await assert.rejects(call("other.wav"), /approve/);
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

test("CLI rejects links, devices, directories and oversized files before reading", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const project = join(root, "project");
  await mkdir(project);
  await writeFile(join(root, "outside.wav"), noiseProbe().wav);
  await symlink("..", join(project, "parent"));
  await symlink("../outside.wav", join(project, "link.wav"));
  await assert.rejects(readWav(project, "../outside.wav"), /project-relative/);
  await assert.rejects(readWav(project, "parent/outside.wav"), /symlink/);
  await assert.rejects(readWav(project, "link.wav"), /regular file/);
  await assert.rejects(readWav("/dev", "null"), /regular file/);
  await assert.rejects(readWav(root, "project"), /regular file/);
  await truncate(join(root, "outside.wav"), MAX_WAV_BYTES + 1);
  await assert.rejects(readWav(root, "outside.wav"), /8 MiB/);
});
