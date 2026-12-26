import assert from "node:assert/strict";
import { test } from "node:test";
import { noiseProbe } from "../src/core/probe.ts";
import { inspectClip, MAX_AUDIO_BYTES, validatePath } from "../src/core/audio.ts";
import { inspectWav } from "../src/core/wav.ts";

function stereoWav(frames: number, sampleRate = 44100) {
  const wav = Buffer.alloc(44 + frames * 4);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(sampleRate, 24);
  wav.writeUInt32LE(sampleRate * 4, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(frames * 4, 40);
  return wav;
}

test("only project-relative file paths are accepted", () => {
  assert.equal(validatePath("./out/你好 world.wav"), "out/你好 world.wav");
  for (const path of ["", ".", "out/", "out/../a.wav", "..\\a.wav", "~/a.wav", "/a.wav", "C:/a.wav",
    "//host/a.wav", "file:///a.wav", "https://host/a.wav", "a\0.wav"]) {
    assert.throws(() => validatePath(path), /project-relative/);
  }
});

test("inspect mono and stereo PCM, including odd-sized metadata and a nonzero byte offset", () => {
  assert.deepEqual(inspectClip({ path: "test.WaV", bytes: noiseProbe().wav }),
    { mime: "audio/wav", duration: 4, sampleRate: 16000, channels: 1 });
  const stereo = stereoWav(508032);
  const junk = Buffer.from("JUNK\x01\0\0\0X\0");
  const wav = Buffer.concat([Buffer.alloc(3), stereo.subarray(0, 12), junk, stereo.subarray(12)]).subarray(3);
  wav.writeUInt32LE(wav.length - 8, 4);
  assert.deepEqual(inspectWav(wav), { duration: 11.52, sampleRate: 44100, channels: 2 });
});

test("reject malformed chunks, including those after valid audio", () => {
  assert.throws(() => inspectWav(Buffer.from("not a WAV")), /RIFF/);
  const wav = stereoWav(2);
  assert.throws(() => inspectWav(wav.subarray(0, -1)), /size/);
  wav.writeUInt32LE(12, 40);
  assert.throws(() => inspectWav(wav), /Truncated/);
  wav.writeUInt32LE(4, 40);
  assert.throws(() => inspectWav(wav), /Truncated/);
  const duplicate = Buffer.concat([stereoWav(1), stereoWav(1).subarray(36)]);
  duplicate.writeUInt32LE(duplicate.length - 8, 4);
  assert.throws(() => inspectWav(duplicate), /Duplicate/);
});

test("reject inconsistent or empty WAV data", () => {
  const wav = stereoWav(1);
  wav.writeUInt16LE(3, 20);
  assert.throws(() => inspectWav(wav), /PCM/);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt32LE(48000, 24);
  assert.throws(() => inspectWav(wav), /rate/);
  assert.throws(() => inspectWav(stereoWav(0)), /empty/);
});

test("inspect extensible PCM and leave compressed WAV duration unknown", () => {
  const wav = stereoWav(1);
  const extension = Buffer.from("16001000030000000100000000001000800000aa00389b71", "hex");
  const extended = Buffer.concat([wav.subarray(0, 36), extension, wav.subarray(36)]);
  extended.writeUInt32LE(extended.length - 8, 4);
  extended.writeUInt32LE(40, 16);
  extended.writeUInt16LE(0xfffe, 20);
  assert.deepEqual(inspectWav(extended), inspectWav(wav));
  wav.writeUInt16LE(7, 20);
  wav.writeUInt16LE(8, 34);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt32LE(44100 * 2, 28);
  assert.deepEqual(inspectWav(wav), { channels: 2, sampleRate: 44100 });
});

test("require a sample rate and complete mono PCM samples", () => {
  const clip = { path: "recording.PCM", bytes: Buffer.alloc(16000) };
  for (const sampleRate of [undefined, 7999, 16000.5, 48001, NaN]) {
    assert.throws(() => inspectClip({ ...clip, sampleRate }), /sampleRate/);
  }
  assert.deepEqual(inspectClip({ ...clip, sampleRate: 8000 }), { mime: "audio/pcm", duration: 1, sampleRate: 8000, channels: 1 });
  assert.throws(() => inspectClip({ ...clip, sampleRate: 48000, bytes: Buffer.alloc(1) }), /16-bit/);
  assert.throws(() => inspectClip({ ...clip, sampleRate: 48000, bytes: Buffer.alloc(0) }), /empty/);
});

test("enforce duration for WAV and raw PCM, and size for every format", () => {
  const frames = 1200 * 8000;
  const wav = (count: number) => inspectClip({ path: "long.wav", bytes: stereoWav(count, 8000) });
  assert.equal(wav(frames).duration, 1200);
  assert.throws(() => wav(frames + 1), /20 minutes/);
  const pcm = { path: "long.pcm", sampleRate: 8000, bytes: Buffer.alloc((frames + 1) * 2) };
  assert.throws(() => inspectClip(pcm), /20 minutes/);
  assert.throws(() => inspectClip({ path: "long.ogg", bytes: new Uint8Array(MAX_AUDIO_BYTES + 1) }), /37.5 MiB/);
});

test("check compressed headers without asserting codec, rate or duration", () => {
  const headers = [
    ["a.MP3", "audio/mpeg", "fffb54c0"],
    ["a.mp3", "audio/mpeg", "494433040000000000020000fffb54c0"],
    ["a.m4a", "audio/mp4", "00000010667479704d34412000000000"],
    ["a.WeBM", "audio/webm", "1a45dfa3874282847765626d"],
    ["a.ogg", "audio/ogg", "4f6767530002" + "00".repeat(20) + "010100"],
  ] as const;
  for (const [path, mime, header] of headers) {
    const bytes = Buffer.from(header, "hex");
    assert.deepEqual(inspectClip({ path, bytes }), { mime });
    assert.throws(() => inspectClip({ path, bytes: stereoWav(2) }), /header/);
    assert.throws(() => inspectClip({ path, bytes: bytes.subarray(0, -1) }), /header/);
  }
  assert.throws(() => inspectClip({ path: "renamed.flac", bytes: stereoWav(2) }), /Unsupported/);
});
