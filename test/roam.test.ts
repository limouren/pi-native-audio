import { cp, mkdir, mkdtemp, readFile, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { makeThing, Things } from "@earendil-works/pi-roam/v1/server";
import { owner, TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall, NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { placeholder } from "../src/core/listen.ts";
import { noiseProbe, toolName } from "../src/core/probe.ts";
import { MAX_WAV_BYTES } from "../src/core/wav.ts";
import { ListenKind } from "../src/roam/contract.ts";
import { readWav } from "../src/roam/read.ts";

async function fixture(t: TestContext, probeOnly = false) {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp("src", join(root, "src"), { recursive: true });
  await cp("package.json", join(root, "package.json"));
  if (probeOnly) {
    const worker = join(root, "src/roam/worker.ts");
    await writeFile(worker, (await readFile(worker, "utf8")).replace("const probeOnly = false;", "const probeOnly = true;"));
  }
  const server = await testServer({ plugins: [root, TEST_MODEL_PROVIDER] }, context);
  t.after(() => server.close(context));
  const harness = await testHarness(server, { plugins: [root] }, context);
  t.after(() => harness.close(context));
  return { server, harness };
}

test("Roam exposes listen only with a session grant and rejects a non-Codex model", async t => {
  const { server, harness } = await fixture(t);
  const by = await owner(server, context);
  const open = await harness.harness(context);
  const root = await open.durable.root(context);
  const names = async () => {
    await open.ready(context);
    return (await root.agent(context)).tools.map(tool => tool.name);
  };
  assert(!(await names()).includes("listen"));
  const { thing } = await server.host.root(async ctx => makeThing(await ctx.get(Things, {}), ListenKind, {
    workspace: harness.workspace, name: "Listen", input: {}, by: { kind: "person", person: by.person },
  }, ctx), context);
  await harness.held(thing, held => held.granted.has("use"), context);
  const tools = await names();
  assert(tools.includes("listen"));
  assert(!tools.includes(toolName));
  harness.respond([
    fauxAssistantMessage([fauxToolCall("listen", { path: "example.wav" })], { stopReason: "toolUse" }),
    fauxAssistantMessage("done"),
  ]);
  assert.equal((await harness.ask("listen", context)).status, "done");
  assert.equal(harness.results()[0]?.isError, true);
  assert.match(harness.results()[0]!.text, /OpenAI Codex/);
  assert.deepEqual(harness.errors, []);
});

test("Roam adds synthetic audio only to a matching Codex result, including retries", async t => {
  const { harness } = await fixture(t, true);
  const captured: unknown[] = [];
  let text = "";
  harness.respond([
    fauxAssistantMessage([fauxToolCall(toolName, {}, { id: "call_123|fc_123" })], { stopReason: "toolUse" }),
    async (ctx, options, _state, model) => {
      const message = ctx.messages.at(-1);
      if (message?.role === "toolResult" && message.content[0]?.type === "text") text = message.content[0].text;
      const payload = { input: [{ type: "function_call_output", call_id: "call_123", output: text }] };
      const send = options!.onPayload!;
      const original = { id: model.id, api: model.api, baseUrl: model.baseUrl };
      try {
        Object.assign(model, { id: "gpt-6.3-astra", api: "openai-codex-responses", baseUrl: "https://chatgpt.com/backend-api" });
        captured.push(await send(payload, model), await send(payload, model));
        Object.assign(model, { api: "openai-responses", baseUrl: "https://api.openai.com/v1" });
        captured.push(await send(payload, model));
      } finally { Object.assign(model, original); }
      return fauxAssistantMessage("done");
    },
  ]);
  assert.equal((await harness.ask("probe", context)).status, "done");
  assert.deepEqual(harness.results(), [{ tool: toolName, isError: false, text }]);
  assert(text.includes(placeholder));
  assert.doesNotMatch(text, /base64|bursts|gapAfter/);
  assert.equal(captured.length, 3);
  assert.deepEqual(captured[0], captured[1]);
  assert.match(JSON.stringify(captured[0]).slice(0, 600), /data:audio\/wav;base64,UklGR/);
  assert.deepEqual(captured[2], { input: [{ type: "function_call_output", call_id: "call_123", output: text }] });
  assert.deepEqual(harness.errors, []);
});

test("Roam reads a bounded regular file from the conversation environment without following links", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-env-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cwd = join(root, "project");
  await mkdir(join(cwd, "out"), { recursive: true });
  const env = new NodeExecutionEnv({ cwd });
  const { wav } = noiseProbe();
  const path = join(cwd, "out/sample.wav");
  await writeFile(path, wav);
  assert(Buffer.from(await readWav(env, "out/sample.wav", context)).equals(wav));
  await symlink(root, join(cwd, "outside"));
  await symlink(path, join(cwd, "link.wav"));
  await assert.rejects(readWav(env, "outside/project/out/sample.wav", context), /symbolic/);
  await assert.rejects(readWav(env, "link.wav", context));
  await assert.rejects(readWav(env, "out", context));
  await truncate(path, MAX_WAV_BYTES + 1);
  await assert.rejects(readWav(env, "out/sample.wav", context), /8 MiB/);
});
