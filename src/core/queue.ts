import { hash, randomUUID } from "node:crypto";
import type { Clip } from "./audio.ts";
import { generateContent, interactions } from "./google.ts";
import { inlineAudio } from "./inline.ts";
import { placeholder } from "./listen.ts";
import { type AudioModel, type AudioRoute, audioRoute, googleRequestLimit, unsupportedModel } from "./provider.ts";
import { responses } from "./responses.ts";
import { type Batch, record } from "./wire.ts";

type Pending = Batch & {
  provider: string;
  modelId: string;
  route: AudioRoute;
  expires: number;
  timer: NodeJS.Timeout;
  requestHash?: string;
};

const LIFETIME_MS = 60_000;
const attachers = {
  "openai-codex": responses,
  google: generateContent,
  "google-vertex": generateContent,
  "google-ai-ultra": interactions,
};

export class AudioQueue {
  readonly #pending = new Map<string, Pending>();
  #closed = false;

  prepare(scope: string, model: AudioModel, callId: string, clips: readonly Clip[]): string {
    if (this.#closed) throw new Error("Audio is disabled.");
    const route = audioRoute(model);
    if (!route) throw new Error(unsupportedModel);
    if (!scope || !model.provider || !callId || callId.startsWith("|") || callId.includes("/")) {
      throw new Error("Expected a direct audio tool call.");
    }
    if (this.#current(scope)) throw new Error("Use one listen call per request with an array of paths.");
    const audio = inlineAudio(route, clips);
    // Distinguish stale results even if a host reuses an ID and both batches have identical metadata.
    const metadata = audio.map(({ label }, i) => audio.length === 1 ? label : `${i + 1}. ${label}`).join("; ");
    const text = `Prepared ${metadata}. ${placeholder} Ref: ${randomUUID()}.`;
    this.#pending.set(scope, {
      provider: model.provider, modelId: model.id, route, callId, text, audio,
      expires: Date.now() + LIFETIME_MS,
      timer: setTimeout(() => this.clear(scope), LIFETIME_MS).unref(),
    });
    return text;
  }

  attach(scope: string, model: AudioModel | undefined, payload: unknown) {
    const pending = this.#current(scope);
    if (!pending) return;
    if (model?.provider !== pending.provider || model.id !== pending.modelId || audioRoute(model) !== pending.route) {
      this.clear(scope);
      return;
    }
    if (!record(payload) || (payload.model !== undefined && payload.model !== model.id)) return;
    const changed = attachers[pending.route](payload, pending);
    if (!changed) return;
    // Never hash the expanded audio or retain the rest of the conversation for retries.
    const original = JSON.stringify(payload);
    const digest = hash("sha256", original);
    if (pending.requestHash && pending.requestHash !== digest) return;
    if (pending.route !== "openai-codex" && Buffer.byteLength(JSON.stringify(changed)) > googleRequestLimit(pending.route)) {
      this.clear(scope);
      return;
    }
    pending.requestHash = digest;
    return changed;
  }

  #current(scope: string) {
    const pending = this.#pending.get(scope);
    if (pending && Date.now() >= pending.expires) {
      this.clear(scope);
      return;
    }
    return pending;
  }

  clear(scope: string) {
    clearTimeout(this.#pending.get(scope)?.timer);
    this.#pending.delete(scope);
  }

  close() {
    this.#closed = true;
    for (const scope of this.#pending.keys()) this.clear(scope);
  }
}
