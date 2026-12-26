import { type Clip, formatForPath, inspectClip, needsSampleRate } from "./audio.ts";
import { MAX_BATCH_BYTES, MAX_CLIPS } from "./listen.ts";
import { audioMime, type AudioRoute, googleRequestLimit } from "./provider.ts";

export type InlineClip = { mime: string; data: string; label: string; rate: number | undefined };

export function inlineAudio(route: AudioRoute, clips: readonly Clip[]): InlineClip[] {
  if (!clips.length || clips.length > MAX_CLIPS || clips.reduce((n, clip) => n + clip.bytes.byteLength, 0) > MAX_BATCH_BYTES) {
    throw new Error(`Select 1 to ${MAX_CLIPS} clips with at most 64 MiB of source data in total.`);
  }
  let encoded = 0;
  return clips.map(clip => {
    const mime = audioMime(route, clip.path);
    const { duration, sampleRate, channels } = inspectClip(clip);
    const length = 4 * Math.ceil(clip.bytes.byteLength / 3);
    encoded += length;
    if (route === "openai-codex") {
      if (duration !== undefined && duration > 1200) throw new Error("Audio exceeds 20 minutes.");
      if (`data:${mime};base64,`.length + length > 50 * 1024 * 1024) {
        throw new Error("Audio exceeds the 50 MiB inline limit after Base64 encoding.");
      }
    } else if (encoded >= googleRequestLimit(route)) {
      throw new Error("Audio exceeds the Google inline request limit. Use shorter clips.");
    }
    const bytes = Buffer.from(clip.bytes.buffer, clip.bytes.byteOffset, clip.bytes.byteLength);
    const format = formatForPath(clip.path).toUpperCase();
    const metadata = [duration && `${duration.toFixed(2)} s`, sampleRate && `${sampleRate} Hz`,
      channels === 1 ? "mono" : channels === 2 ? "stereo" : channels && `${channels} channels`].filter(Boolean);
    const label = metadata.length ? `${format}: ${metadata.join(", ")}` : format;
    return { mime, data: bytes.toString("base64"), label, rate: needsSampleRate(mime) ? sampleRate : undefined };
  });
}
