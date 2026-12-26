export const MAX_WAV_BYTES = 8 * 1024 * 1024;

export function validatePath(path: string): string {
  const relative = path.replace(/^\.\//, "");
  if (relative.startsWith("~") || /[:\\\x00-\x1f\x7f]/.test(relative) || !relative.isWellFormed() ||
      relative.split("/").some(part => !part || part === "." || part === "..")) {
    throw new Error("Select a project-relative file path using / and no .. components.");
  }
  return relative;
}

export function inspectWav(bytes: Uint8Array) {
  if (bytes.byteLength > MAX_WAV_BYTES) throw new Error("WAV exceeds 8 MiB.");
  const wav = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (wav.length < 12 || wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") {
    throw new Error("Expected a RIFF/WAVE file.");
  }
  if (wav.readUInt32LE(4) !== wav.length - 8) throw new Error("WAV size does not match its RIFF header.");

  let format: { channels: number; sampleRate: number } | undefined;
  let duration: number | undefined;
  for (let offset = 12; offset < wav.length;) {
    const start = offset + 8;
    if (start > wav.length) throw new Error("Truncated WAV chunk header.");
    const id = wav.toString("latin1", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    offset = start + size + (size % 2); // RIFF pads odd chunks to a word boundary.
    if (offset > wav.length) throw new Error("Truncated WAV chunk.");

    if (id === "fmt ") {
      if (format) throw new Error("Duplicate WAV format chunk.");
      if (size !== 16 && !(size === 18 && wav.readUInt16LE(start + 16) === 0)) {
        throw new Error("Unsupported WAV format chunk. Use 16-bit PCM.");
      }
      const channels = wav.readUInt16LE(start + 2);
      const sampleRate = wav.readUInt32LE(start + 4);
      if (wav.readUInt16LE(start) !== 1 || wav.readUInt16LE(start + 14) !== 16 || (channels !== 1 && channels !== 2)) {
        throw new Error("Use a 16-bit PCM mono or stereo WAV.");
      }
      const frameSize = channels * 2;
      if (!sampleRate || wav.readUInt16LE(start + 12) !== frameSize || wav.readUInt32LE(start + 8) !== sampleRate * frameSize) {
        throw new Error("Invalid WAV sample rate, frame size or byte rate.");
      }
      format = { channels, sampleRate };
    } else if (id === "data") {
      if (!format) throw new Error("WAV format chunk must precede audio data.");
      if (duration !== undefined) throw new Error("Duplicate WAV data chunk.");
      const frameSize = format.channels * 2;
      if (!size || size % frameSize !== 0) throw new Error("WAV data is empty or contains an incomplete frame.");
      duration = size / frameSize / format.sampleRate;
      if (duration > 30) throw new Error("WAV exceeds 30 seconds.");
    }
  }
  if (!format || duration === undefined) throw new Error("Missing WAV format or data chunk.");
  return { duration, ...format };
}
