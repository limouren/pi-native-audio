import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { join } from "node:path";
import { MAX_AUDIO_BYTES, validatePath } from "../core/audio.ts";

export async function readAudio(cwd: string, path: string, maxBytes = MAX_AUDIO_BYTES, signal?: AbortSignal) {
  signal?.throwIfAborted();
  if (process.platform !== "linux" && process.platform !== "darwin") {
    throw new Error("Local listening currently requires Linux or macOS.");
  }
  const parts = validatePath(path).split("/");
  const file = parts.pop()!;
  let directory = await realpath(cwd);
  for (const part of parts) {
    directory = join(directory, part);
    if (!(await lstat(directory)).isDirectory()) throw new Error("Expected a directory, not a symlink or file.");
  }
  const target = join(directory, file);
  const selected = await lstat(target, { bigint: true });
  if (!selected.isFile() || selected.nlink !== 1n) throw new Error("Select a regular file, not a link or device.");
  const limit = Math.min(MAX_AUDIO_BYTES, maxBytes);
  if (selected.size > limit) throw new Error(`Audio exceeds the limit of ${limit} bytes.`);
  if (await realpath(target) !== target) throw new Error("Audio path must not contain symlinks.");

  // A file can be replaced between lstat and open. Never follow a link or wait on a FIFO.
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const opened = await handle.stat({ bigint: true });
    if (!opened.isFile() || opened.dev !== selected.dev || opened.ino !== selected.ino ||
        opened.size !== selected.size || opened.ctimeNs !== selected.ctimeNs || await realpath(target) !== target) {
      throw new Error("Audio file changed before reading.");
    }
    const bytes = Buffer.alloc(Number(selected.size));
    let offset = 0;
    while (offset < bytes.length) {
      signal?.throwIfAborted();
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset);
      if (!bytesRead) throw new Error("Audio file was truncated during reading.");
      offset += bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    if (after.size !== opened.size || after.ctimeNs !== opened.ctimeNs) throw new Error("Audio file changed during reading.");
    return bytes;
  } finally {
    await handle.close();
  }
}
