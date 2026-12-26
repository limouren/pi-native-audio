import { type Clip, inspectClip } from "./audio.ts";
import { MAX_BATCH_BYTES, MAX_CLIPS } from "./listen.ts";

const MAX_URL_BYTES = 50 * 1024 * 1024;

export function inlineAudio(clips: readonly Clip[]) {
  if (!clips.length || clips.length > MAX_CLIPS || clips.reduce((n, clip) => n + clip.bytes.byteLength, 0) > MAX_BATCH_BYTES) {
    throw new Error(`Select 1 to ${MAX_CLIPS} clips with at most 64 MiB of source data in total.`);
  }
  return clips.map(clip => {
    const { mime, duration, sampleRate, channels } = inspectClip(clip);
    const prefix = `data:${mime};base64,`;
    if (prefix.length + 4 * Math.ceil(clip.bytes.byteLength / 3) > MAX_URL_BYTES) {
      throw new Error("Audio exceeds the 50 MiB inline limit after Base64 encoding.");
    }
    const bytes = Buffer.from(clip.bytes.buffer, clip.bytes.byteOffset, clip.bytes.byteLength);
    const url = prefix + bytes.toString("base64");
    const part = () => ({
      type: "input_audio" as const,
      audio_url: url,
      ...(mime === "audio/pcm" ? { format: { type: mime, sample_rate: sampleRate } } : {}),
    });
    const format = clip.path.slice(clip.path.lastIndexOf(".") + 1).toUpperCase();
    const metadata = [duration && `${duration.toFixed(2)} s`, sampleRate && `${sampleRate} Hz`,
      channels === 1 ? "mono" : channels === 2 ? "stereo" : channels && `${channels} channels`].filter(Boolean);
    return { part, label: metadata.length ? `${format}: ${metadata.join(", ")}` : format };
  });
}
