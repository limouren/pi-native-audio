function readFormat(fmt: Buffer) {
  if (fmt.length !== 16 && (fmt.length < 18 || fmt.readUInt16LE(16) !== fmt.length - 18)) {
    throw new Error("Invalid WAV format chunk size.");
  }
  let codec = fmt.readUInt16LE(0);
  const channels = fmt.readUInt16LE(2);
  const sampleRate = fmt.readUInt32LE(4);
  const blockSize = fmt.readUInt16LE(12);
  const bits = fmt.readUInt16LE(14);
  if (codec === 0xfffe) {
    if (fmt.length < 40) throw new Error("Truncated extensible WAV format.");
    // WAVE_FORMAT_EXTENSIBLE stores standard codec IDs in the first field of a subtype GUID.
    if (fmt.toString("hex", 28, 40) === "00001000800000aa00389b71") codec = fmt.readUInt32LE(24);
  }
  if (!codec || !channels || !sampleRate || !blockSize) throw new Error("Invalid WAV format, channels, sample rate or block size.");
  if (codec !== 1 && codec !== 3) return { channels, sampleRate, frameSize: undefined };
  const validBits = codec === 1 ? [8, 16, 24, 32, 64] : [32, 64];
  if (!validBits.includes(bits)) throw new Error("Invalid WAV PCM or floating-point sample width.");
  const frameSize = channels * bits / 8;
  if (blockSize !== frameSize || fmt.readUInt32LE(8) !== sampleRate * frameSize) {
    throw new Error("Invalid WAV frame size or byte rate.");
  }
  return { channels, sampleRate, frameSize };
}

export function inspectWav(bytes: Uint8Array) {
  const wav = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (wav.length < 12 || wav.toString("latin1", 0, 4) !== "RIFF" || wav.toString("latin1", 8, 12) !== "WAVE") {
    throw new Error("Expected a RIFF/WAVE file.");
  }
  if (wav.readUInt32LE(4) !== wav.length - 8) throw new Error("WAV size does not match its RIFF header.");

  let format: ReturnType<typeof readFormat> | undefined;
  let dataSize: number | undefined;
  for (let offset = 12; offset < wav.length;) {
    const start = offset + 8;
    if (start > wav.length) throw new Error("Truncated WAV chunk header.");
    const id = wav.toString("latin1", offset, offset + 4);
    const size = wav.readUInt32LE(offset + 4);
    offset = start + size + (size % 2); // RIFF pads odd chunks to a word boundary.
    if (offset > wav.length) throw new Error("Truncated WAV chunk.");

    if (id === "fmt ") {
      if (format) throw new Error("Duplicate WAV format chunk.");
      format = readFormat(wav.subarray(start, start + size));
    } else if (id === "data") {
      if (!format) throw new Error("WAV format chunk must precede audio data.");
      if (dataSize !== undefined) throw new Error("Duplicate WAV data chunk.");
      if (!size) throw new Error("WAV data is empty.");
      dataSize = size;
    }
  }
  if (!format || dataSize === undefined) throw new Error("Missing WAV format or data chunk.");
  const { channels, sampleRate, frameSize } = format;
  if (!frameSize) return { channels, sampleRate };
  if (dataSize % frameSize) throw new Error("WAV data contains an incomplete frame.");
  return { channels, sampleRate, duration: dataSize / frameSize / sampleRate };
}
