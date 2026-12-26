import { isDeepStrictEqual } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { validatePath } from "../core/audio.ts";
import { listenDescription, loadClips, MAX_CLIPS } from "../core/listen.ts";
import { description, noiseProbe, toolName } from "../core/probe.ts";
import { audioRoute, unsupportedModel } from "../core/provider.ts";
import { AudioQueue } from "../core/queue.ts";
import { readAudio } from "./read-audio.ts";

function approvedPaths(pi: ExtensionAPI): string | string[] | undefined {
  const file = pi.getFlag("listen-file");
  const files = pi.getFlag("listen-files");
  if (file !== undefined && files !== undefined) throw new Error("Use either --listen-file or --listen-files, not both.");
  if (typeof file === "string") {
    validatePath(file);
    return file;
  }
  if (typeof files !== "string") return;

  const expected = `--listen-files requires a JSON array of 1 to ${MAX_CLIPS} project-relative path strings.`;
  let paths: unknown;
  try {
    paths = JSON.parse(files);
  } catch (error) {
    if (error instanceof SyntaxError) throw new Error(expected);
    throw error;
  }
  if (!Array.isArray(paths) || !paths.length || paths.length > MAX_CLIPS || !paths.every(path => typeof path === "string")) {
    throw new Error(expected);
  }
  paths.forEach(validatePath);
  return paths;
}

export default function register(pi: ExtensionAPI) {
  pi.registerFlag("listen-file", {
    type: "string",
    description: "Allow listen to send one exact project-relative audio file once to the active model.",
  });
  pi.registerFlag("listen-files", {
    type: "string",
    description: "Allow listen to send an ordered batch once to the active model. Supply a JSON array of project-relative audio paths.",
  });
  pi.registerFlag("audio-probe", {
    type: "boolean",
    description: "Enable audio_probe for a synthetic listening test.",
  });

  // Pi applies CLI flags after the factory runs and retains them across session switches.
  pi.on("session_start", ({ reason }, session) => {
    if (reason !== "startup") return;
    const approved = approvedPaths(pi);
    const probe = pi.getFlag("audio-probe") === true;
    if (approved === undefined && !probe) return;
    const scope = session.sessionManager.getSessionId();
    const cwd = session.cwd;
    const queue = new AudioQueue();
    let closed = false;

    const active = (ctx: ExtensionContext) => !closed && scope === ctx.sessionManager.getSessionId() && cwd === ctx.cwd;
    function check(ctx: ExtensionContext, signal?: AbortSignal) {
      signal?.throwIfAborted();
      if (!active(ctx)) throw new Error("Audio permission does not apply to this session.");
      const route = audioRoute(ctx.model);
      if (!ctx.model || !route || ctx.model.provider !== route) throw new Error(unsupportedModel);
      return { model: ctx.model, route };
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

    if (approved !== undefined) {
      const approvedProvider = session.model?.provider;
      let used = false;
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
          if (model.provider !== approvedProvider) throw new Error("Provider changed. Restart Pi to authorize this provider.");
          if (used || !isDeepStrictEqual(path, approved)) {
            throw new Error("Start Pi with --listen-file <path> or --listen-files <JSON> to approve the exact path or ordered batch.");
          }
          used = true;
          const clips = await loadClips(route, approved, sampleRate, (relative, maxBytes) => readAudio(cwd, relative, maxBytes, signal));
          const current = check(ctx, signal);
          if (current.route !== route || current.model.id !== model.id) throw new Error("Model changed during listen.");
          const text = queue.prepare(scope, model, callId, clips);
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
          const { model } = check(ctx, signal);
          const { wav, bursts, gapAfter } = noiseProbe();
          const text = queue.prepare(scope, model, callId, [{ path: "probe.wav", bytes: wav }]);
          return { content: [{ type: "text", text }], details: { bursts, gapAfter } };
        },
      });
    }
  });
}
