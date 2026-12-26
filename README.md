# Pi Audio

Use `listen` to send one or more recordings to GPT-6.3 Astra through **OpenAI Codex**. The model receives the original audio in its tool result, not a transcript or measurements. The plugin does not change providers, replace `read`, transcode files or use the Files API.

## Pi Roam

Install the source once with `pi-roam plugin install "$HOME/pi-audio"`. Select **OpenAI Codex → GPT-6.3 Astra**. Ask the main agent to listen to a file or compare several recordings. For example:

> Use one listen call to compare `before.wav` and `after.m4a`. Which take has a longer pause after the first sentence?

**Enabling this plugin makes `listen` available across Roam without a separate setting or per-file prompt.** The model can send recordings from its working folder if it has machine Work, Coding tools Read and Use on the Codex provider. The tool checks the provider, model and permissions before reading and before attaching audio. The old session setting does not control access. To disable the tool, turn off **Native audio** on the Plugins page. See [Roam setup and privacy](src/roam/README.md).

## Pi coding agent

Sign in to **OpenAI Codex**. From a trusted folder on Linux or macOS, run:

```sh
pi -e "$HOME/pi-audio/src/coding-agent/extension.ts" \
  --model openai-codex/gpt-6.3-astra \
  --listen-file out/hello-zh.wav \
  -p 'Listen to out/hello-zh.wav. Transcribe in Traditional Chinese and mark uncertain syllables.'
```

For a comparison, supply the exact paths in order as a JSON array:

```sh
pi -e "$HOME/pi-audio/src/coding-agent/extension.ts" \
  --model openai-codex/gpt-6.3-astra \
  --listen-files '["before.wav","after.m4a"]' \
  -p 'Use listen once with path ["before.wav","after.m4a"]. Compare the pauses.'
```

Choose one flag. It authorizes a single attempt, even on a file error. Without either flag the CLI does not register `listen`. `pi install "$HOME/pi-audio"` loads the extension automatically; `pi remove "$HOME/pi-audio"` undoes that installation.

## Input and limits

| Files | Tool arguments |
|---|---|
| WAV, MP3, M4A, WebM, Ogg | `{"path":"clip.mp3"}` |
| Raw mono signed 16-bit little-endian PCM | `{"path":"mic.pcm","sampleRate":16000}` |
| Ordered batch, including raw PCM | `{"path":["a.ogg","b.pcm"],"sampleRate":24000}` |

Only raw PCM needs a sample rate. Specify an integer from 8,000 to 48,000 Hz. All raw clips in the same call use that rate. No FFmpeg installation is required.

- **Astra:** 20 minutes per recording, 50 MiB per inline Base64 data URL including its prefix (just under 37.5 MiB per source file), and 64 MiB of decoded audio across the request, including prior context. OpenAI checks codec support, compressed duration and total decoded size. A file that fits the local checks can still exceed the provider's limits.
- **Plugin:** one `listen` call per model request, up to 32 paths and 64 MiB of source data in that call. These local memory limits are separate from the decoded limit. Use short clips in a fresh conversation if a request is too large.
- **Access:** use `/` and paths relative to a trusted working folder. The readers reject traversal and symbolic links. The CLI also rejects hard links. Do not use a folder where someone can swap directories during a read.
- **Privacy:** each call sends the complete files, including metadata. Paths, descriptions and replies can remain in history. Audio stays out of tool history. The plugin holds an in-memory snapshot for matching retries for up to 60 seconds. Transport caches, other plugins that inspect outbound requests, and provider retention are separate.

A prepared result is not proof of receipt. If the model reports `NO AUDIO`, do not rely on a listening judgment. Check the selected provider and limits. The ordinary OpenAI provider with ChatGPT subscription sharing rejected audio in testing. The plugin never switches providers automatically.

## Verify

Tested with Pi coding agent and Pi Roam 1.12.0. For development, use Node 26.15.1 or later. Run `npm ci --ignore-scripts`, `npm run check`, `pi-roam plugin check .` and `npm test`. Offline tests do not need a login.

For a live CLI check, run this in a fresh session. It generates four seconds of synthetic noise and never opens a recording:

```sh
pi -ne -ns -np -nc -na --no-mcp --no-builtin-tools --no-session \
  -e "$HOME/pi-audio/src/coding-agent/extension.ts" \
  --model openai-codex/gpt-6.3-astra --audio-probe --mode json \
  -p 'Call audio_probe once. How many bursts are there? After which burst is the longest internal gap? Number from 1. If audio is absent, say NO AUDIO.'
```

Compare the reply with `bursts` and `gapAfter` in the tool execution details. Repeat without `--audio-probe` as a negative control. To test real file handling, use fresh synthetic clips with hidden patterns in each container and compare the reported pairs in order. This verifies transport, not pronunciation accuracy.

## Compatibility

The shared core validates clips, encodes inline audio and matches the current tool result in the outgoing [Responses request](https://developers.openai.com/api/reference/resources/responses/methods/create). The hosts handle file access and provider identity. See [OpenAI audio understanding](https://developers.openai.com/api/docs/guides/audio-understanding) for model limits. Recheck [Pi #3200](https://github.com/earendil-works/pi/issues/3200) on upgrades. Disable this adapter before enabling a native replacement.
