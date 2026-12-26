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

export function mimeForPath(path: string): string {
  switch (extname(path).toLowerCase()) {
    case ".wav": return "audio/wav";
    case ".mp3": return "audio/mpeg";
    case ".m4a": return "audio/mp4";
    case ".webm": return "audio/webm";
    case ".ogg": return "audio/ogg";
    case ".pcm": return "audio/pcm";
    default: throw new Error("Unsupported audio extension. Use .wav, .mp3, .m4a, .webm, .ogg or .pcm.");
  }
}

export function validatePcmRate(sampleRate: number | undefined): number {
  if (sampleRate === undefined || !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 48000) {
    throw new Error("Raw .pcm requires an integer sampleRate from 8000 to 48000 Hz. Do not guess it.");
  }
  return sampleRate;
}

function hasMp3Frame(data: Buffer) {
  let start = 0;
  if (data.toString("latin1", 0, 3) === "ID3") {
    if (data.length < 10) return false;
    // ID3v2 stores its payload length as four seven-bit digits, excluding the header and optional footer.
    for (const digit of data.subarray(6, 10)) {
      if (digit > 127) return false;
      start = start * 128 + digit;
    }
    start += data[3] === 4 && (data.readUInt8(5) & 0x10) ? 20 : 10;
  }
  if (start + 4 > data.length) return false;
  const frame = data.readUInt16BE(start);
  const rates = data.readUInt8(start + 2);
  // MPEG sync and Layer III, excluding reserved version, bit rate and sample rate.
  return (frame & 0xffe6) === 0xffe2 && (frame & 0x18) !== 0x08 && (rates & 0xf0) !== 0xf0 && (rates & 0x0c) !== 0x0c;
}

function matchesHeader(mime: string, data: Buffer) {
  switch (mime) {
    case "audio/mpeg": return hasMp3Frame(data);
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
    case "audio/ogg": {
      if (data.length < 27 || data.toString("latin1", 0, 5) !== "OggS\0") return false;
      const segments = data.readUInt8(26);
      return segments > 0 && data.length > 27 + segments;
    }
    default: return false;
  }
}

export function inspectClip({ path, bytes, sampleRate }: Clip): AudioInfo {
  const mime = mimeForPath(path);
  if (!bytes.byteLength) throw new Error("Audio file is empty.");
  if (bytes.byteLength > MAX_AUDIO_BYTES) throw new Error("Audio file exceeds 37.5 MiB.");
  let info: AudioInfo;
  if (mime === "audio/wav") {
    info = { mime, ...inspectWav(bytes) };
  } else if (mime === "audio/pcm") {
    const rate = validatePcmRate(sampleRate);
    if (bytes.byteLength % 2) throw new Error("Raw .pcm must contain complete signed 16-bit little-endian mono samples.");
    info = { mime, sampleRate: rate, channels: 1, duration: bytes.byteLength / 2 / rate };
  } else {
    if (!matchesHeader(mime, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))) {
      throw new Error(`Audio header does not match ${mime}.`);
    }
    return { mime };
  }
  if (info.duration !== undefined && info.duration > 20 * 60) throw new Error("Audio exceeds 20 minutes.");
  return info;
}
