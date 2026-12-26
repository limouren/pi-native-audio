import { hash, randomUUID } from "node:crypto";
import { placeholder } from "./listen.ts";
import { inspectWav } from "./wav.ts";

type Route = { api: string; baseUrl: string; id: string };
type Pending = {
  provider: string;
  callId: string;
  itemId: string | undefined;
  text: string;
  url: string;
  expires: number;
  timer: NodeJS.Timeout;
  requestHash?: string;
};

const LIFETIME_MS = 60_000;
const MAX_REQUEST_BYTES = 16 * 1024 * 1024;

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function audioRoute(model: Route | undefined) {
  if (model?.id !== "gpt-6.3-astra") return;
  if (model.api === "openai-codex-responses" && model.baseUrl === "https://chatgpt.com/backend-api") return "openai-codex";
  if (model.api === "openai-responses" && model.baseUrl === "https://api.openai.com/v1") return "openai";
}

function hasAudio(parts: unknown) {
  return Array.isArray(parts) && parts.some(part => record(part) && part.type === "input_audio");
}

function followsResult(item: Record<string, unknown>) {
  return item.type === "function_call_output" || item.type === "custom_tool_call_output" || item.type === "configuration_update";
}

function findOutput(input: unknown[], pending: Pending) {
  let foundCall = false;
  let target: Record<string, unknown> | undefined;
  for (const item of input) {
    if (!record(item) || hasAudio(item.output) || hasAudio(item.content) || item.type === "input_audio") return;
    // Sibling results and Pi's trailing configuration update can follow the result, not a new turn.
    if (target && !followsResult(item)) return;
    if (item.call_id !== pending.callId) continue;
    if (item.type === "function_call") {
      if (foundCall || (item.name !== "listen" && item.name !== "audio_probe")) return;
      if (pending.itemId && item.id !== undefined && item.id !== pending.itemId) return;
      foundCall = true;
    } else if (item.type === "function_call_output" && !target && item.output === pending.text) {
      target = item;
    } else return;
  }
  return target;
}

export class AudioQueue {
  readonly #pending = new Map<string, Pending>();
  #closed = false;

  prepare(scope: string, provider: string, callId: string, wav: Uint8Array): string {
    if (this.#closed) throw new Error("Audio is disabled.");
    // Pi stores the Responses item ID alongside the wire call ID.
    const [wireId, itemId] = callId.split("|");
    if (!scope || !provider || !wireId || callId.includes("/")) throw new Error("Expected a direct audio tool call.");
    if (this.#current(scope)) throw new Error("Only one recording can be prepared per request.");
    const { duration, sampleRate, channels } = inspectWav(wav);
    // Distinguish stale tool results even if a host reuses an ID and both WAVs have identical metadata.
    const metadata = `${duration.toFixed(2)} s, ${sampleRate} Hz, ${channels === 1 ? "mono" : "stereo"}`;
    const text = `Prepared WAV: ${metadata}. ${placeholder} Ref: ${randomUUID()}.`;
    this.#pending.set(scope, {
      provider, callId: wireId, itemId, text,
      url: `data:audio/wav;base64,${Buffer.from(wav).toString("base64")}`,
      expires: Date.now() + LIFETIME_MS,
      timer: setTimeout(() => this.clear(scope), LIFETIME_MS).unref(),
    });
    return text;
  }

  attach(scope: string, model: (Route & { provider: string }) | undefined, payload: unknown) {
    const pending = this.#current(scope);
    if (!pending) return;
    if (model?.provider !== pending.provider || audioRoute(model) !== "openai-codex") {
      this.clear(scope);
      return;
    }
    if (!record(payload) || !Array.isArray(payload.input) || (payload.model !== undefined && payload.model !== model.id)) return;
    const input: unknown[] = payload.input;
    const target = findOutput(input, pending);
    if (!target) return;
    const output = [{ type: "input_text", text: pending.text }, { type: "input_audio", audio_url: pending.url }];
    const request = { ...payload, input: input.map(item => item === target ? { ...target, output } : item) };
    const serialized = JSON.stringify(request);
    if (Buffer.byteLength(serialized) > MAX_REQUEST_BYTES) return;
    // Permit an identical retry without retaining the rest of the conversation.
    const digest = hash("sha256", serialized);
    if (pending.requestHash && pending.requestHash !== digest) return;
    pending.requestHash = digest;
    return request;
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
