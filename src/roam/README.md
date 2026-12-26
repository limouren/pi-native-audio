# Native audio

Ask the main agent to listen to recordings in its working folder using GPT-6.3 Astra on OpenAI Codex. The plugin adds audio to the current model request. It does not transcribe separately, change providers, or use the Files API.

## Listen

Select **OpenAI Codex → GPT-6.3 Astra**. Then ask, for example:

- “Listen to `out/take.mp3`. When does the speaker pause?”
- “Compare `a.wav` and `b.m4a` in one listen call. Which voice sounds clearer?”
- “Listen to `mic.pcm` at 16000 Hz.”

The plugin accepts WAV, MP3, M4A, WebM, Ogg and raw PCM. For raw PCM, specify the sample rate (8000–48000 Hz). Use mono, signed 16-bit little-endian samples. Use one rate for all raw files in a batch. Container files supply their own rates.

## Permissions and privacy

Enabling the plugin registers `listen` automatically across Roam. There is **no separate session setting or per-file confirmation**. The main agent can send files when it has **Use** on the selected Codex provider, **Work** on the machine and **Read** enabled in Coding tools. The old **Listen to WAV files** setting has no effect. Turn off **Native audio** on the Plugins page to disable this tool across Roam.

Use trusted working folders. Paths must be relative and must not contain symbolic links. The plugin checks parent directories, but it cannot lock them against simultaneous changes. It sends each requested file in full, including metadata. Tool history records paths and preparation information but not audio bytes. The worker holds a snapshot for identical retries for up to 60 seconds. Host transport caches and provider retention are separate.

A prepared result is not proof of delivery. If the model reports `NO AUDIO`, do not rely on a listening judgment. Check provider access and the limits below. Try shorter clips in a fresh conversation if needed.

## Limits

Astra accepts up to 20 minutes per clip, 50 MiB per inline data URL (just under 37.5 MiB of file data), and 64 MiB of decoded audio across the request, including prior context. This plugin additionally bounds one call to 32 files and 64 MiB of source data. OpenAI checks codec support, compressed clip duration and the total decoded size. The Codex transport may impose smaller limits.
