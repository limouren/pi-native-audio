import type { InlineClip } from "./inline.ts";

export type Batch = { callId: string; text: string; audio: InlineClip[] };
export type Item = Record<string, unknown>;

export function record(value: unknown): value is Item {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function audioTool(name: unknown) {
  return name === "listen" || name === "audio_probe";
}
