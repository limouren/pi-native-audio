import assert from "node:assert/strict";
import { test } from "node:test";
import { noiseProbe } from "../src/core/probe.ts";
import { inspectWav, MAX_WAV_BYTES, validatePath } from "../src/core/wav.ts";

function stereoWav(frames: number) {
  const wav = Buffer.alloc(44 + frames * 4);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(44100, 24);
  wav.writeUInt32LE(44100 * 4, 28);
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
  assert.deepEqual(inspectWav(noiseProbe().wav), { duration: 4, sampleRate: 16000, channels: 1 });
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

test("reject compressed, inconsistent or empty audio and enforce both limits", () => {
  const wav = stereoWav(1);
  wav.writeUInt16LE(3, 20);
  assert.throws(() => inspectWav(wav), /PCM/);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt32LE(48000, 24);
  assert.throws(() => inspectWav(wav), /rate/);
  assert.throws(() => inspectWav(stereoWav(0)), /empty/);
  assert.equal(inspectWav(stereoWav(30 * 44100)).duration, 30);
  assert.throws(() => inspectWav(stereoWav(30 * 44100 + 1)), /30 seconds/);
  assert.throws(() => inspectWav(new Uint8Array(MAX_WAV_BYTES + 1)), /8 MiB/);
});
