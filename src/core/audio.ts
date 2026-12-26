import { extname } from "node:path";
import { inspectWav } from "./wav.ts";

export const MAX_AUDIO_BYTES = 37.5 * 1024 * 1024;
export type Clip = { path: string; bytes: Uint8Array; sampleRate?: number | undefined };
type AudioInfo = { mime: string; duration?: number; sampleRate?: number; channels?: number };

export function validatePath(path: string): string {
  const relative = path.replace(/^\.\//, "");
  if (relative.startsWith("~") || /[:\\\x00-\x1f\x7f]/.test(relative) || !relative.isWellFormed() ||
      relative.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("Select a project-relative file path using / and no .. components.");
  }
  return relative;
}

export function formatForPath(path: string): string {
  return extname(path).slice(1).toLowerCase();
}

export function mimeForPath(path: string): string {
  switch (formatForPath(path)) {
    case "wav": return "audio/wav";
    case "mp3":
    case "mpeg":
    case "mpg":
    case "mpga": return "audio/mpeg";
    case "m4a": return "audio/mp4";
    case "webm": return "audio/webm";
    case "ogg": return "audio/ogg";
    case "pcm": return "audio/pcm";
    case "l16": return "audio/l16";
    case "alaw": return "audio/alaw";
    case "mulaw": return "audio/mulaw";
    case "aiff":
    case "aif": return "audio/aiff";
    case "aac": return "audio/aac";
    case "flac": return "audio/flac";
    case "opus": return "audio/opus";
    default: throw new Error("Unsupported audio extension. Use .wav, .mp3, .m4a, .webm, .ogg, .pcm, .l16, .alaw, .mulaw, " +
      ".aiff, .aif, .aac, .flac, .opus, .mpeg, .mpg or .mpga.");
  }
}

const rawBytesPerSample = new Map([
  ["audio/pcm", 2],
  ["audio/l16", 2],
  ["audio/alaw", 1],
  ["audio/mulaw", 1],
]);

export function needsSampleRate(mime: string): boolean {
  return rawBytesPerSample.has(mime);
}

export function validatePcmRate(sampleRate: number | undefined): number {
  if (sampleRate === undefined || !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000) {
    throw new Error("Raw audio requires an integer sampleRate from 8000 to 48000 Hz. Do not guess it.");
  }
  return sampleRate;
}

function id3Length(data: Buffer) {
  if (data.length < 10 || data.toString("latin1", 0, 3) !== "ID3") return 0;
  // ID3v2 stores its payload length as four seven-bit digits, excluding the header and optional footer.
  let size = 0;
  for (const digit of data.subarray(6, 10)) {
    if (digit > 127) return 0;
    size = size * 128 + digit;
  }
  const footer = data[3] === 4 && (data.readUInt8(5) & 0x10);
  return size + (footer ? 20 : 10);
}

function hasMpegAudioFrame(data: Buffer, mp3: boolean) {
  const start = id3Length(data);
  if (start + 4 > data.length) return false;
  const frame = data.readUInt16BE(start);
  const rates = data.readUInt8(start + 2);
  // Require an elementary audio frame, not a video or program stream containing audio later on.
  const layer = (frame >> 1) & 3;
  return (frame & 0xffe0) === 0xffe0 && (frame & 0x18) !== 0x08 && (mp3 ? layer === 1 : layer !== 0) &&
    (rates & 0xf0) !== 0xf0 && (rates & 0x0c) !== 0x0c;
}

function hasAdtsFrame(data: Buffer) {
  const start = id3Length(data);
  if (start + 7 > data.length) return false;
  const sync = data.readUInt16BE(start);
  const sampleRateIndex = (data.readUInt8(start + 2) >> 2) & 15;
  const headerSize = (sync & 1) ? 7 : 9;
  const frameSize = (data.readUIntBE(start + 3, 3) >> 5) & 0x1fff;
  return (sync & 0xfff6) === 0xfff0 && sampleRateIndex <= 12 && frameSize > headerSize && start + frameSize <= data.length;
}

function matchesHeader(mime: string, data: Buffer, path: string) {
  switch (mime) {
    case "audio/mpeg": return hasMpegAudioFrame(data, formatForPath(path) === "mp3");
    case "audio/aac": return hasAdtsFrame(data);
    case "audio/aiff": {
      if (data.length < 12 || data.toString("latin1", 0, 4) !== "FORM") return false;
      const size = data.readUInt32BE(4);
      const type = data.toString("latin1", 8, 12);
      // The FORM must fit at least the type (4), COMM (26) and SSND (16) before sample data.
      return (type === "AIFF" || type === "AIFC") && size > 46 && size + 8 <= data.length;
    }
    case "audio/flac":
      // The first metadata block must be a 34-byte STREAMINFO, possibly marked as the last block.
      return data.length >= 42 && data.toString("latin1", 0, 4) === "fLaC" && (data.readUInt32BE(4) & 0x7fffffff) === 34;
    case "audio/mp4": {
      if (data.length < 16 || data.toString("latin1", 4, 8) !== "ftyp") return false;
      const size = data.readUInt32BE(0);
      const brand = data.toString("latin1", 8, 12);
      return size >= 16 && size <= data.length && /^(M4[ABP] |isom|iso[2-9]|mp4[12]|dash)$/.test(brand);
    }
    case "audio/webm":
      // The EBML signature alone also matches Matroska. Check the WebM DocType.
      return data.length >= 4 && data.readUInt32BE(0) === 0x1a45dfa3 &&
        data.subarray(0, 4096).includes("\x42\x82\x84webm", "latin1");
    case "audio/ogg":
    case "audio/opus": {
      if (data.length < 27 || data.toString("latin1", 0, 5) !== "OggS\0") return false;
      const segments = data.readUInt8(26);
      const payload = 27 + segments;
      if (!segments || data.length <= payload) return false;
      if (mime === "audio/ogg") return true;
      const firstSegment = data.readUInt8(27);
      return data[5] === 2 && firstSegment >= 19 && payload + firstSegment <= data.length &&
        data.toString("latin1", payload, payload + 8) === "OpusHead" && data.readUInt8(payload + 9) > 0;
    }
    default: return false;
  }
}

export function inspectClip({ path, bytes, sampleRate }: Clip): AudioInfo {
  const mime = mimeForPath(path);
  if (!bytes.byteLength) throw new Error("Audio file is empty.");
  if (bytes.byteLength > MAX_AUDIO_BYTES) throw new Error("Audio file exceeds 37.5 MiB.");
  if (mime === "audio/wav") return { mime, ...inspectWav(bytes) };
  const bytesPerSample = rawBytesPerSample.get(mime);
  if (bytesPerSample !== undefined) {
    const rate = validatePcmRate(sampleRate);
    if (bytes.byteLength % bytesPerSample) throw new Error(`Raw .${formatForPath(path)} must contain complete 16-bit mono samples.`);
    return { mime, sampleRate: rate, channels: 1, duration: bytes.byteLength / bytesPerSample / rate };
  }
  if (!matchesHeader(mime, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), path)) {
    throw new Error(`Audio header does not match ${mime}.`);
  }
  return { mime };
}
