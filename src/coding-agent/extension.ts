import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { listenDescription } from "../core/listen.ts";
import { description, noiseProbe, toolName } from "../core/probe.ts";
import { AudioQueue, audioRoute } from "../core/responses.ts";
import { validatePath } from "../core/wav.ts";
import { readWav } from "./read-wav.ts";

export default function register(pi: ExtensionAPI) {
  pi.registerFlag("listen-file", {
    type: "string",
    description: "Allow listen to send this project-relative WAV once to OpenAI Codex.",
  });
  pi.registerFlag("audio-probe", {
    type: "boolean",
    description: "Enable audio_probe for a synthetic OpenAI Codex listening test.",
  });

  // Pi applies CLI flags after the factory runs and retains them across session switches.
  pi.on("session_start", ({ reason }, session) => {
    if (reason !== "startup") return;
    const approved = pi.getFlag("listen-file");
    const probe = pi.getFlag("audio-probe") === true;
    if (typeof approved !== "string" && !probe) return;
    const scope = session.sessionManager.getSessionId();
    const cwd = session.cwd;
    const queue = new AudioQueue();
    let closed = false;

    const active = (ctx: ExtensionContext) => !closed && scope === ctx.sessionManager.getSessionId() && cwd === ctx.cwd;
    function check(ctx: ExtensionContext, signal?: AbortSignal) {
      signal?.throwIfAborted();
      if (!active(ctx)) throw new Error("Audio permission does not apply to this session.");
      if (ctx.model?.provider !== "openai-codex" || audioRoute(ctx.model) !== "openai-codex") {
        throw new Error("Select openai-codex/gpt-6.3-astra for native listening.");
      }
      return ctx.model.provider;
    }

    const clear = () => queue.clear(scope);
    pi.on("before_provider_request", ({ payload }, ctx) => {
      if (!active(ctx) || ctx.signal?.aborted) return clear();
      return queue.attach(scope, ctx.model, payload);
    });
    pi.on("message_end", ({ message }) => { if (message.role === "assistant") clear(); });
    pi.on("agent_end", clear);
    pi.on("model_select", clear);
    pi.on("session_before_compact", clear);
    pi.on("session_before_tree", clear);
    pi.on("session_shutdown", () => {
      closed = true;
      queue.close();
    });

    if (typeof approved === "string") {
      validatePath(approved);
      let used = false;
      pi.registerTool({
        name: "listen",
        label: "Listen",
        description: listenDescription,
        exposure: "model-only",
        executionMode: "sequential",
        parameters: Type.Object({ path: Type.String() }),
        async execute(callId, { path }, signal, _update, ctx) {
          check(ctx, signal);
          if (used || path !== approved) throw new Error("Start Pi with --listen-file <path> to approve this recording.");
          used = true;
          const wav = await readWav(cwd, path, signal);
          const text = queue.prepare(scope, check(ctx, signal), callId, wav);
          return { content: [{ type: "text", text }], details: {} };
        },
      });
    }
    if (probe) {
      pi.registerTool({
        name: toolName,
        label: "Audio probe",
        description,
        exposure: "model-only",
        parameters: Type.Object({}),
        async execute(callId, _args, signal, _update, ctx) {
          const provider = check(ctx, signal);
          const { wav, bursts, gapAfter } = noiseProbe();
          const text = queue.prepare(scope, provider, callId, wav);
          return { content: [{ type: "text", text }], details: { bursts, gapAfter } };
        },
      });
    }
  });
}
