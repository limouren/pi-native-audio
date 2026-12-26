import { randomUUID } from "node:crypto";
import { contribute, defineFacet, obj, str, untilAborted, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey, type ConversationKey, type Location } from "@earendil-works/pi-roam/v1/harness";
import { CodingToolsKind } from "@earendil-works/pi-roam/v1/tools";
import {
  defineExtension, GenerationTask, hook, raiseAsAgents, RequestSettled,
} from "@earendil-works/pi-roam/v1/worker";
import {
  defineTool, HarnessPlugins, type HeldThing, HeldThings, type Holding, interfaceSlot, SessionHarness, thingHarness,
} from "@earendil-works/pi-roam/v1/worker/harness";
import { listenDescription } from "../core/listen.ts";
import { description, noiseProbe, toolName } from "../core/probe.ts";
import { AudioQueue, audioRoute } from "../core/responses.ts";
import { validatePath } from "../core/wav.ts";
import { ListenKind, SendWav } from "./contract.ts";
import { audio } from "./plugin.ts";
import { readWav } from "./read.ts";

// Only a disposable test build replaces the real tool with a synthetic diagnostic.
const probeOnly = false;

function hasAccess(holding: Holding | null | undefined, grant: string, provider: string, machine: string) {
  if (!holding) return false;
  const { things } = holding;
  const permission = things.get(ListenKind.name)?.at(-1);
  const codex = things.get(interfaceSlot("pi.providers.model-provider", "pi.providers"))
    ?.find(item => item.thing === provider && item.kind === "pi.providers.openai-codex");
  const computer = things.get(interfaceSlot("pi.environments.machine", "pi.environments"))
    ?.find(item => item.thing === machine);
  const coding = things.get(CodingToolsKind.name)?.at(-1) as HeldThing<typeof CodingToolsKind> | undefined;
  if (permission?.thing !== grant || permission.depth !== 0 || permission.ref.state.value.kind !== "live" ||
      !permission.ref.granted.has("use")) return false;
  if (codex?.ref.state.value.kind !== "live" || !codex.ref.granted.has("use")) return false;
  if (computer?.ref.state.value.kind !== "live" || !computer.ref.granted.has("work")) return false;
  if (coding?.ref.state.value.kind !== "live") return false;
  const use = withTicks(coding.ref, "use");
  return use !== undefined && !use.disabled.value.includes("read");
}

type Approval = Location & { path: string; provider: string; request: string; grant: string; worker: string };
const parameters = obj({ path: str({ max: 4096 }) });

export default defineFacet(host => {
  contribute(host, audio.id("worker"), self => {
    const worker = randomUUID();
    const held = self.registry(HeldThings);
    const harness = self.registry(SessionHarness);
    const queue = new AudioQueue();
    const approvals = new Map<ConversationKey, Approval>();
    function clear(scope: ConversationKey) {
      approvals.delete(scope);
      queue.clear(scope);
    }
    self.onLive(async context => {
      try { await untilAborted(context); }
      finally { queue.close(); }
    });
    self.on(held, () => {
      for (const [scope, { grant, provider, machine }] of approvals) {
        if (!hasAccess(held.value, grant, provider, machine)) clear(scope);
      }
    });
    const hooks = [hook(GenerationTask, {
      async beforeProviderRequest({ model, payload }, api, context) {
        const scope = conversationKey(api.conversationId);
        if (!probeOnly) {
          const approved = approvals.get(scope);
          if (!approved) return;
          const location = await harness.value?.location(scope, context);
          if (location?.machine !== approved.machine || location.folder !== approved.folder ||
              audioRoute(api.models.getModel(model.provider, model.id)) !== "openai-codex" ||
              !hasAccess(held.value, approved.grant, model.provider, approved.machine)) {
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
          const text = queue.prepare(conversationKey(api.conversationId), model.provider, api.callId, wav);
          return { output: [{ type: "text", text }], details: { bursts, gapAfter } };
        },
      });
      self.contribute(HarnessPlugins, [defineExtension({ name: audio.id("probe"), tools: [probe], hooks })]);
      return;
    }

    thingHarness(self, ListenKind, things => {
      const grant = things.at(-1);
      if (grant?.depth !== 0 || !grant.granted.has("use")) return {};
      const listen = defineTool<typeof parameters, never, Approval>({
        name: "listen", direct: true, scope: "main", callers: ["model"],
        description: listenDescription, parameters,
        async execute(args, api, context) {
          const path = validatePath(args.path);
          const scope = conversationKey(api.conversationId);
          const { model } = await api.agent(context);
          if (!model || audioRoute(api.models.getModel(model.provider, model.modelId)) !== "openai-codex") {
            throw new Error("Listen requires GPT-6.3 Astra on OpenAI Codex.");
          }
          const { provider } = model;
          const location = await harness.value?.location(scope, context);
          if (!location || !api.env || api.env.cwd !== location.folder ||
              !hasAccess(held.value, grant.thing, provider, location.machine)) {
            throw new Error("Listen requires session access, OpenAI Codex, machine Work and coding Read.");
          }
          const { machine, folder } = location;
          const approved = api.checkpoint;
          if (!approved) {
            const input = { path, machine, folder, provider };
            const { request, status } = await raiseAsAgents(SendWav, {
              input, why: "The model will receive the whole WAV, including any metadata.",
            }, context);
            if (status !== "open" && status !== "resolved") throw new Error("WAV request closed.");
            const checkpoint = { ...input, request, grant: grant.thing, worker };
            return { kind: "sleep", signals: [RequestSettled.key(request)], checkpoint };
          }
          if (approved.worker !== worker || approved.grant !== grant.thing || approved.provider !== provider ||
              approved.machine !== machine || approved.folder !== folder || approved.path !== path) {
            throw new Error("Listen request changed. Ask for fresh approval.");
          }
          const signal = await api.readSignal(RequestSettled, approved.request, context);
          const result = signal?.kind === "value" && signal.value.status === "resolved" && signal.value.result;
          if (!result || typeof result !== "object" || !("allow" in result) || result.allow !== true) {
            throw new Error("Sending this WAV was not approved.");
          }
          // A session can move to the same path on another machine while approval is pending.
          const reader = await harness.value?.env({ machine: approved.machine, folder: approved.folder }, context);
          if (!reader || reader.cwd !== approved.folder || !hasAccess(held.value, grant.thing, provider, machine)) {
            throw new Error("The approved machine or folder is no longer available.");
          }
          const wav = await readWav(reader, path, context);
          context.abortSignal?.throwIfAborted();
          if (!hasAccess(held.value, grant.thing, provider, machine)) throw new Error("Listen access withdrawn.");
          const text = queue.prepare(scope, provider, api.callId, wav);
          approvals.set(scope, approved);
          return { output: [{ type: "text", text }] };
        },
      });
      return { tools: [listen], hooks };
    });
  });
});
