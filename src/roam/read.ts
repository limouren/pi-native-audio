import { BACKGROUND_CONTEXT, type Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { MAX_WAV_BYTES, validatePath } from "../core/wav.ts";

async function checkParents(env: ExecutionEnv, path: string, context: Context) {
  const parts = path.split("/");
  for (let i = 1; i < parts.length; i++) {
    const info = await env.fileInfo(parts.slice(0, i).join("/"), context);
    if (!info.ok) throw info.error;
    if (info.value.kind !== "directory") throw new Error("Select a WAV without symbolic links.");
  }
}

export async function readWav(env: ExecutionEnv, path: string, context: Context) {
  const relative = validatePath(path);
  await checkParents(env, relative, context);
  const opened = await env.openBinaryReader(relative, { noFollow: true }, context);
  if (!opened.ok) throw opened.error;
  const reader = opened.value;
  try {
    // noFollow covers only the leaf; recheck parents after pinning the open file.
    await checkParents(env, relative, context);
    const info = await reader.info(context);
    if (!info.ok) throw info.error;
    if (info.value.size > MAX_WAV_BYTES) throw new Error("WAV exceeds 8 MiB.");
    const bytes = await reader.read(0, info.value.size + 1, context);
    if (!bytes.ok) throw bytes.error;
    if (bytes.value.length !== info.value.size) throw new Error("WAV size changed while reading.");
    return bytes.value;
  } finally {
    await reader.close(BACKGROUND_CONTEXT);
  }
}
