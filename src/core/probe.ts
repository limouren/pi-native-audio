export const toolName = "audio_probe";
export const description = "Send a synthetic noise-burst WAV to the selected model for a native audio test. Only on explicit request, once, in a disposable test session. Never reads files.";

export function noiseProbe() {
  const bursts = 3 + Math.floor(Math.random() * 4);
  const gapAfter = 1 + Math.floor(Math.random() * (bursts - 1));
  const rate = 16000;
  const pcm = Buffer.alloc(4 * rate * 2);
  for (let i = 0; i < bursts; i++) {
    const start = Math.round(rate * (0.25 + 0.35 * i + (i >= gapAfter ? 0.8 : 0)));
    for (let j = 0; j < rate / 10; j++) {
      pcm.writeInt16LE(Math.floor(Math.random() * 16000) - 8000, (start + j) * 2);
    }
  }
  const header = Buffer.alloc(44);
  header.write("RIFF");
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(pcm.length, 40);
  return { wav: Buffer.concat([header, pcm]), bursts, gapAfter };
}
