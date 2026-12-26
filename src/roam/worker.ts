import { arr, contribute, defineFacet, int, obj, opt, str, union, untilAborted, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey, type ConversationKey, type Location } from "@earendil-works/pi-roam/v1/harness";
import { CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import { defineExtension, GenerationTask, hook } from "@earendil-works/pi-roam/v1/worker";
import {
  defineTool, HarnessPlugins, type HeldThing, HeldThings, type Holding, interfaceSlot, SessionHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { listenDescription, loadClips, MAX_CLIPS } from "../core/listen.ts";
import { description, noiseProbe, toolName } from "../core/probe.ts";
import { AudioQueue, audioRoute } from "../core/responses.ts";
import { audio } from "./plugin.ts";
import { readAudio } from "./read.ts";

// Only a disposable test build replaces the real tool with a synthetic diagnostic.
const probeOnly = false;

function accessError(holding: Holding | null | undefined, provider: string, machine: string) {
  if (!holding) return "Session permissions are unavailable.";
  const { things } = holding;
  // Built-in interface slots use the plugin folder name, not its pi-prefixed namespace.
  const codex = things.get(interfaceSlot("pi.providers.model-provider", "providers"))
    ?.find(item => item.thing === provider && item.kind === "pi.providers.openai-codex");
  const computer = things.get(interfaceSlot("pi.environments.machine", "environments"))
    ?.find(item => item.thing === machine);
  const coding = things.get(CodingToolsKind.name)?.at(-1) as HeldThing<typeof CodingToolsKind> | undefined;
  if (!codex) return "The selected provider is not held as an OpenAI Codex provider.";
  if (codex.ref.state.value.kind !== "live" || !codex.ref.granted.has("use")) return "Listen requires Use on OpenAI Codex.";
  if (!computer) return "The selected machine is not held in this session.";
  if (computer.ref.state.value.kind !== "live" || !computer.ref.granted.has("work")) return "Listen requires Work on this machine.";
  if (coding?.ref.state.value.kind !== "live") return "Coding tools are unavailable.";
  const use = withTicks(coding.ref, "use");
  if (!use || use.disabled.value.includes("read")) return "Listen requires Read in Coding tools.";
}

type Source = Location & { provider: string };
const path = str({ min: 1, max: 4096 });
const parameters = obj({
  path: union([path, arr(path, { min: 1, max: MAX_CLIPS })]),
  sampleRate: opt(int({ min: 8000, max: 48000 })),
});

export default defineFacet(host => {
  contribute(host, audio.id("worker"), self => {
    const held = self.registry(HeldThings);
    const harness = self.registry(SessionHarness);
    const queue = new AudioQueue();
    const sources = new Map<ConversationKey, Source>();
    function clear(scope: ConversationKey) {
      sources.delete(scope);
      queue.clear(scope);
    }
    self.onLive(async context => {
      try { await untilAborted(context); }
      finally { queue.close(); }
    });
    self.on(held, () => {
      for (const [scope, { provider, machine }] of sources) {
        if (accessError(held.value, provider, machine)) clear(scope);
      }
    });
    const hooks = [hook(GenerationTask, {
      async beforeProviderRequest({ model, payload }, api, context) {
        const scope = conversationKey(api.conversationId);
        if (!probeOnly) {
          const source = sources.get(scope);
          if (!source) return;
          const location = await harness.value?.location(scope, context);
          if (model.provider !== source.provider || location?.machine !== source.machine || location.folder !== source.folder ||
              audioRoute(api.models.getModel(model.provider, model.id)) !== "openai-codex" ||
              accessError(held.value, model.provider, source.machine)) {
            clear(scope);
            return;
          }
        }
        const changed = queue.attach(scope, model, payload);
        return changed ? { payload: changed } : undefined;
      },
      afterResponse(message, api) {
        if (message.stopReason !== "error") clear(conversationKey(api.conversationId));
      },
      onRunEnd(_end, api) { clear(conversationKey(api.conversationId)); },
    })];

    if (probeOnly) {
      const probe = defineTool({
        name: toolName, direct: true, callers: ["model"], description, parameters: obj({}),
        async execute(_args, api, context) {
          const { model } = await api.agent(context);
          if (!model) throw new Error("No model selected.");
          const { wav, bursts, gapAfter } = noiseProbe();
          const text = queue.prepare(conversationKey(api.conversationId), model.provider, api.callId, [{ path: "probe.wav", bytes: wav }]);
          return { output: [{ type: "text", text }], details: { bursts, gapAfter } };
        },
      });
      self.contribute(HarnessPlugins, [defineExtension({ name: audio.id("probe"), tools: [probe], hooks })]);
      return;
    }

    const listen = defineTool({
      name: "listen", direct: true, scope: "main", callers: ["model"],
      description: listenDescription, parameters,
      async execute(args, api, context) {
        const scope = conversationKey(api.conversationId);
        const { model } = await api.agent(context);
        if (!model || audioRoute(api.models.getModel(model.provider, model.modelId)) !== "openai-codex") {
          throw new Error("Listen requires GPT-6.3 Astra on OpenAI Codex.");
        }
        const { provider } = model;
        const location = await harness.value?.location(scope, context);
        if (!location || !api.env || location.folder !== api.env.cwd) throw new Error("Check the conversation's working folder.");
        const { machine, folder } = location;
        function checkAccess() {
          context.abortSignal?.throwIfAborted();
          const denied = accessError(held.value, provider, machine);
          if (denied) throw new Error(denied);
        }
        checkAccess();
        // api.env can predate a move to another machine with the same working path.
        const env = await harness.value?.env({ machine, folder }, context);
        if (!env || env.cwd !== folder) throw new Error("Working environment unavailable.");
        const clips = await loadClips(args.path, args.sampleRate, (relative, limit) => {
          checkAccess();
          return readAudio(env, relative, context, limit);
        });
        checkAccess();
        const text = queue.prepare(scope, provider, api.callId, clips);
        sources.set(scope, { machine, folder, provider });
        return { output: [{ type: "text", text }] };
      },
    });
    self.contribute(HarnessPlugins, [defineExtension({ name: audio.id("listen"), tools: [listen], hooks })]);
  });
});
