# Native audio

Ask the main agent to listen to recordings in its working folder using Gemini or GPT-6.3 Astra. The plugin adds audio to the current model request. It does not transcribe separately, change providers, or use the Files API.

## Listen

Select a model on a direct provider. Use **Google** or **Google AI Ultra plan** with a supported Gemini 3+ chat model, **Google Vertex AI** with Gemini 4 Carbon, Hydrogen, Neon or Gemini Helium, or **OpenAI Codex** with GPT-6.3 Astra. Radius, OpenRouter and Antigravity ACP do not work with this plugin. The tool does not change your provider.

Then ask, for example:

- “Listen to `out/take.mp3`. When does the speaker pause?”
- “Compare `a.wav` and `b.m4a` in one listen call. Which voice sounds clearer?”
- “Listen to `mic.pcm` at 16000 Hz.”

All routes accept WAV, MP3, M4A, WebM and Ogg. Gemini also accepts FLAC, MPEG audio and Opus. Google and Google AI Ultra support AIFF and ADTS AAC. Astra supports raw mono signed 16-bit little-endian `.pcm`. Google AI Ultra accepts raw mono `.l16`, `.alaw` and `.mulaw`. Specify the sample rate (8000–48000 Hz) only for raw files. Use one rate for all raw files in a batch.

## Permissions and privacy

Enabling the plugin registers `listen` automatically across Roam. There is **no separate session setting or per-file confirmation**. The main agent can send files when it has **Use** on the selected provider, **Work** on the machine and **Read** enabled in Coding tools. The old **Listen to WAV files** setting has no effect. Turn off **Native audio** on the Plugins page to disable this tool across Roam.

Use trusted working folders. Paths must be relative and must not contain symbolic links. The plugin checks parent directories, but it cannot lock them against simultaneous changes. It sends each requested file in full, including metadata. Tool history records paths and preparation information but not audio bytes. The worker holds a snapshot for identical retries for up to 60 seconds. Host transport caches and provider retention are separate.

A prepared result is not proof of delivery. If the model reports `NO AUDIO`, do not rely on a listening judgment. Check provider access and the limits below. Try shorter clips in a fresh conversation if needed.

## Limits

The plugin caps GenerateContent requests (Google and Vertex AI) at 20 MiB and Interactions requests (Google AI Ultra) at 100 MiB, including history and Base64. Provider limits may be lower. Each source file must be at most 37.5 MiB.

Astra accepts up to 20 minutes per clip, 50 MiB per inline data URL (just under 37.5 MiB of file data), and 64 MiB of decoded audio across the request, including prior context. This plugin additionally bounds one call to 32 files and 64 MiB of source data. OpenAI checks codec support, compressed clip duration and the total decoded size. The Codex transport may impose smaller limits.
