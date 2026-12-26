import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context, contribute, createHost, defineFacet } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { fauxAssistantMessage, fauxToolCall, NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import {
  HarnessPlugins, HeldThings, type Holding, interfaceSlot, type OpenHarness, SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { MAX_AUDIO_BYTES } from "../src/core/audio.ts";
import { placeholder } from "../src/core/listen.ts";
import { noiseProbe } from "../src/core/probe.ts";
import { readAudio } from "../src/roam/read.ts";
import workerFacet from "../src/roam/worker.ts";

test("Roam exposes listen by default and rejects unsupported models at execution", async t => {
  const pluginRoot = await mkdtemp(join(tmpdir(), "pi-audio-"));
  t.after(() => rm(pluginRoot, { recursive: true, force: true }));
  await cp("src", join(pluginRoot, "src"), { recursive: true });
  await cp("package.json", join(pluginRoot, "package.json"));
  const server = await testServer({ plugins: [pluginRoot, TEST_MODEL_PROVIDER] }, context);
  t.after(() => server.close(context));
  const harness = await testHarness(server, { plugins: [pluginRoot] }, context);
  t.after(() => harness.close(context));
  const open = await harness.harness(context);
  const root = await open.durable.root(context);
  await open.ready(context);
  const tools = (await root.agent(context)).tools.map(tool => tool.name);
  assert(tools.includes("listen"));
  assert(!tools.includes("audio_probe"));
  harness.respond([
    fauxAssistantMessage([fauxToolCall("listen", { path: "example.wav" })], { stopReason: "toolUse" }),
    fauxAssistantMessage("done"),
  ]);
  assert.equal((await harness.ask("listen", context)).status, "done");
  assert.equal(harness.results()[0]?.isError, true);
  assert.match(harness.results()[0]!.text, /OpenAI Codex/);
  assert.deepEqual(harness.errors, []);
});

test("Roam listen attaches audio only to matching Codex requests and retries", async t => {
  const root = await mkdtemp(join(tmpdir(), "pi-audio-roam-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const { wav } = noiseProbe();
  await writeFile(join(root, "clip.wav"), wav);
  const env = new NodeExecutionEnv({ cwd: root });

  const providerId = "prov-codex";
  const machineId = "mach-1";
  const location = { machine: machineId, folder: root };
  const codex = {
    provider: providerId, id: "gpt-6.3-astra", api: "openai-codex-responses", baseUrl: "https://chatgpt.com/backend-api",
  };
  const makeHolding = (disabled: string[] = []): Holding => ({
    things: new Map([
      [interfaceSlot("pi.providers.model-provider", "providers"), [{
        thing: providerId, kind: "pi.providers.openai-codex",
        ref: { state: { value: { kind: "live" } }, granted: new Set(["use"]) },
      }]],
      [interfaceSlot("pi.environments.machine", "environments"), [{
        thing: machineId, kind: "pi.environments.machine",
        ref: { state: { value: { kind: "live" } }, granted: new Set(["work"]) },
      }]],
      [CodingToolsKind.name, [{
        thing: "coding-1", kind: CodingToolsKind.name,
        ref: { state: { value: { kind: "live" } }, granted: new Set(["use"]), disabled: { value: disabled } },
      }]],
    ]),
  } as unknown as Holding);

  let setHeld!: (value: Holding) => void;
  const host = createHost({ onError: error => { throw error; } });
  t.after(() => host.close(context));
  const stub = defineFacet((h, self) => {
    h.serve(HarnessPlugins, {
      compose: table => new Map(table.flatMap(entry => entry.value.map(ext => [ext.name, { plugin: entry.plugin, value: ext }]))),
    });
    h.serve(HeldThings, { compose: table => table[0]?.value ?? null });
    h.serve(SessionHarness, { compose: table => table[0]?.value });
    contribute(h, "test.held", heldSelf => {
      const held = heldSelf.writable<Holding | undefined>(makeHolding());
      setHeld = value => held.set(value);
      heldSelf.contribute(HeldThings, held);
    });
    self.contribute(SessionHarness, {
      location: async () => location,
      env: async () => env,
    } as unknown as OpenHarness);
  });

  const report = await host.load([
    { name: "test.stub", facet: stub },
    { name: "limouren.audio", facet: workerFacet },
  ] as unknown as Parameters<typeof host.load>[0], context);
  assert.deepEqual(report.failed, []);

  const extensions = await host.registry(HarnessPlugins, context);
  const ext = extensions.value.get("limouren.audio.listen")?.value;
  assert(ext);
  const listen = ext.tools?.[0] as { name: string; execute: Function };
  assert.equal(listen.name, "listen");
  const before = (ext.hooks?.[0] as { handlers: { beforeProviderRequest: Function } }).handlers.beforeProviderRequest;

  const models = {
    getModel: (_provider: string, id: string) => id === codex.id ? codex : { ...codex, id, api: "openai-responses", baseUrl: "https://api.openai.com/v1" },
  };
  const api = {
    conversationId: "conv-1",
    callId: "call_123|fc_123",
    env,
    models,
    agent: async () => ({ model: { provider: providerId, modelId: codex.id } }),
  };

  const result = await listen.execute({ path: "clip.wav" }, api, context);
  const text = result.output[0].text as string;
  assert(text.includes(placeholder));
  assert.doesNotMatch(text, /base64|UklGR/);

  const payload = { input: [{ type: "function_call_output", call_id: "call_123", output: text }] };
  const first = await before({ model: codex, payload }, api, context);
  const retry = await before({ model: codex, payload }, api, context);
  assert.deepEqual(first, retry);
  assert.match(JSON.stringify(first).slice(0, 600), /data:audio\/wav;base64,UklGR/);

  // Switching to an unsupported model clears the pending snapshot and does not attach audio.
  const wrongModel = { ...codex, id: "other", api: "openai-responses", baseUrl: "https://api.openai.com/v1" };
  assert.equal(await before({ model: wrongModel, payload }, api, context), undefined);
  assert.equal(await before({ model: codex, payload }, api, context), undefined);

  // Revoking Read in Coding tools clears pending audio and rejects subsequent calls.
  const second = await listen.execute({ path: "clip.wav" }, api, context);
  const secondPayload = { input: [{ type: "function_call_output", call_id: "call_123", output: second.output[0].text }] };
  setHeld(makeHolding(["read"]));
  assert.equal(await before({ model: codex, payload: secondPayload }, api, context), undefined);
  await assert.rejects(() => listen.execute({ path: "clip.wav" }, api, context), /Read in Coding tools/);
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
  assert(Buffer.from(await readAudio(env, "out/sample.wav", context)).equals(wav));
  await assert.rejects(readAudio(env, "out/sample.wav", context, wav.length - 1), /too large/i);
  await symlink(root, join(cwd, "outside"));
  await symlink(path, join(cwd, "link.wav"));
  await assert.rejects(readAudio(env, "outside/project/out/sample.wav", context), /symbolic/);
  await assert.rejects(readAudio(env, "link.wav", context));
  await assert.rejects(readAudio(env, "out", context));
  await truncate(path, MAX_AUDIO_BYTES + 1);
  await assert.rejects(readAudio(env, "out/sample.wav", context), /too large/i);
});
