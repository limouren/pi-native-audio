import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { listenDescription, loadClips, MAX_CLIPS } from "../core/listen.ts";
import { description, noiseProbe, toolName } from "../core/probe.ts";
import { audioRoute, unsupportedModel } from "../core/provider.ts";
import { AudioQueue } from "../core/queue.ts";
import { readAudio } from "./read-audio.ts";

export default function register(pi: ExtensionAPI) {
  const queue = new AudioQueue();
  let closed = false;
  let probeRegistered = false;

  pi.registerFlag("audio-probe", {
    type: "boolean",
    description: "Enable audio_probe for a synthetic listening test.",
  });

  const scope = (ctx: ExtensionContext) => ctx.sessionManager.getSessionId();
  const clear = (_event: unknown, ctx: ExtensionContext) => queue.clear(scope(ctx));

  function check(ctx: ExtensionContext, signal?: AbortSignal) {
    signal?.throwIfAborted();
    if (closed) throw new Error("Audio is disabled.");
    const route = audioRoute(ctx.model);
    if (!ctx.model || !route || ctx.model.provider !== route) throw new Error(unsupportedModel);
    return { model: ctx.model, route };
  }

  pi.registerTool({
    name: "listen",
    label: "Listen",
    description: listenDescription,
    exposure: "model-only",
    executionMode: "sequential",
    parameters: Type.Object({
      path: Type.Union([Type.String(), Type.Array(Type.String(), { minItems: 1, maxItems: MAX_CLIPS })]),
      sampleRate: Type.Optional(Type.Integer({ minimum: 8000, maximum: 48000 })),
    }),
    async execute(callId, { path, sampleRate }, signal, _update, ctx) {
      const { model, route } = check(ctx, signal);
      const cwd = ctx.cwd;
      const clips = await loadClips(route, path, sampleRate, (relative, maxBytes) => readAudio(cwd, relative, maxBytes, signal));
      const current = check(ctx, signal);
      if (current.route !== route || current.model.id !== model.id || ctx.cwd !== cwd) {
        throw new Error("Session changed during listen.");
      }
      const text = queue.prepare(scope(ctx), model, callId, clips);
      return { content: [{ type: "text", text }], details: {} };
    },
  });

  pi.on("before_provider_request", ({ payload }, ctx) => {
    const id = scope(ctx);
    if (closed || ctx.signal?.aborted) return queue.clear(id);
    return queue.attach(id, ctx.model, payload);
  });
  pi.on("message_end", ({ message }, ctx) => { if (message.role === "assistant") queue.clear(scope(ctx)); });
  pi.on("agent_end", clear);
  pi.on("model_select", clear);
  pi.on("session_before_compact", clear);
  pi.on("session_before_tree", clear);
  pi.on("session_shutdown", () => {
    closed = true;
    queue.close();
  });

  // Pi applies CLI flags after the factory runs.
  pi.on("session_start", ({ reason }, ctx) => {
    queue.clear(scope(ctx));
    if (reason !== "startup" || probeRegistered || pi.getFlag("audio-probe") !== true) return;
    probeRegistered = true;
    pi.registerTool({
      name: toolName,
      label: "Audio probe",
      description,
      exposure: "model-only",
      parameters: Type.Object({}),
      async execute(callId, _args, signal, _update, toolCtx) {
        const { model } = check(toolCtx, signal);
        const { wav, bursts, gapAfter } = noiseProbe();
        const text = queue.prepare(scope(toolCtx), model, callId, [{ path: "probe.wav", bytes: wav }]);
        return { content: [{ type: "text", text }], details: { bursts, gapAfter } };
      },
    });
  });
}
