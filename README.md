# Pi Native Audio

This project adds a `listen` tool to Pi coding agent and Pi Roam so your agent can listen directly to audio files in your project. Compare takes, check pauses and timing, transcribe speech, or judge audio quality without FFmpeg or a separate transcription step.

Built to bridge the gap until Pi adds built-in audio support ([Pi #3200](https://github.com/earendil-works/pi/issues/3200)), `listen` sends the original audio straight to your selected Gemini or GPT-6.3 Astra model. It does not transcode files, use the Files API, or switch providers automatically.

## Getting Started

Sign in to a supported direct provider (`google`, `google-vertex`, `google-ai-ultra`, or `openai-codex`). Routers and proxies such as Radius, OpenRouter, and Antigravity ACP are not supported.

### Pi coding agent (CLI)

Run these steps from a trusted project folder on Linux or macOS.

1. Install the package:

   ```sh
   pi install npm:pi-native-audio
   ```

   To try it for one run without installing, pass `-e npm:pi-native-audio` instead. To uninstall later, run `pi remove npm:pi-native-audio`.

2. Start Pi with a supported model and ask it to listen to one or more recordings:

   ```sh
   pi --model google/gemini-4-neon \
     -p 'Listen to take.flac. When does the speaker pause?'
   ```

   Or start an interactive session (for example, `pi --model openai-codex/gpt-6.3-astra`) and ask in chat:
   - "Listen to `out/hello-zh.wav`. Transcribe in Traditional Chinese and mark uncertain syllables."
   - "Use one listen call to compare `before.wav` and `after.m4a`. Which take has a longer pause?"
   - "Listen to `mic.pcm` at 16000 Hz."

### Pi Roam

1. Open **Plugins** → **Add plugin**.
2. Enter `npm:pi-native-audio` in **Source**, click **Look up**, then click **Install**.

   *(Or from the command line, run `pi-roam plugin install npm:pi-native-audio`.)*

3. Confirm that the session grants **Use** on your provider, **Work** on the machine, and **Read** in Coding tools.
4. Select a supported provider and model (for example, **Google → Gemini 4 Neon**).
5. Ask the main agent to listen to one or more project-relative files. For example:
   - "Listen to `out/take.mp3`. When does the speaker pause?"
   - "Use one listen call to compare `before.wav` and `after.m4a`. Which take has a longer pause after the first sentence?"
   - "Listen to `mic.pcm` at 16000 Hz."

## Supported Providers and Formats

### Providers and models

| Pi provider | Supported models |
|---|---|
| `google` | Gemini 3 Flash/Pro variants, Gemini 4 Argon/Carbon/Hydrogen/Neon, Gemini Helium, current Flash/Pro aliases |
| `google-vertex` | Gemini 4 Carbon, Hydrogen, Neon, or Gemini Helium (where available) |
| `google-ai-ultra` | Supported Gemini 3+ chat models offered by your host |
| `openai-codex` | GPT-6.3 Astra |

Use a direct provider at its default endpoint. Gemini 2.5 (audio in function responses is not supported), Radius, Antigravity ACP, OpenRouter, custom endpoints, and the ordinary OpenAI provider with ChatGPT subscription sharing are not supported.

### Audio formats

No FFmpeg installation is required.

| Provider | Accepted formats |
|---|---|
| All supported providers | WAV, MP3, M4A, WebM, Ogg |
| `google`, `google-vertex`, `google-ai-ultra` | Also FLAC, MPEG audio (`.mpeg`, `.mpg`, `.mpga`), Ogg Opus |
| `google`, `google-ai-ultra` | Also AIFF (`.aiff`, `.aif`), ADTS AAC (`.aac`) |
| `google-ai-ultra` (raw mono) | `.l16`, `.alaw`, `.mulaw` *(sample rate required)* |
| `openai-codex` (raw mono) | Signed 16-bit little-endian `.pcm` *(sample rate required)* |

For raw audio (`.pcm`, `.l16`, `.alaw`, `.mulaw`), specify an integer sample rate from 8,000 to 48,000 Hz. All raw clips in the same batch share that rate. On Google routes, use WAV instead of headerless little-endian `.pcm`.

## Limits

- **Plugin:** 1 `listen` call per model request, up to 32 files, 37.5 MiB per file, and 64 MiB of source data per call.
- **Gemini:** 20 MiB prepared request on `google` and `google-vertex`; 100 MiB on `google-ai-ultra` (includes history and Base64; smaller provider limits may apply).
- **GPT-6.3 Astra:** 20 minutes per clip, 50 MiB per inline Base64 data URL (just under 37.5 MiB source file), and 64 MiB of decoded audio across the request (including prior context). OpenAI checks codec support, compressed duration, and decoded size on the server.

## Troubleshooting

### The model replies `NO AUDIO`

A prepared tool result does not guarantee that the provider delivered the audio. Do not rely on a listening judgment if the model reports `NO AUDIO`. Check your selected provider and model, verify size and duration limits, and retry with shorter clips in a fresh conversation.

### Test audio delivery

Run `--audio-probe` in an isolated session to confirm that your provider receives audio. It generates four seconds of synthetic noise bursts and never reads project files:

```sh
pi -ne -ns -np -nc -na --no-mcp --no-builtin-tools --no-session \
  -e npm:pi-native-audio \
  --model google/gemini-4-neon --audio-probe --mode json \
  -p 'Call audio_probe once. How many bursts are there? After which burst is the longest internal gap? Number from 1. If audio is absent, say NO AUDIO.'
```

Compare the reply with `bursts` and `gapAfter` in the tool execution details. Run again without `--audio-probe` as a negative control.

## Development and Compatibility

Tested with Pi coding agent and Pi Roam `1.12.0`. Recheck [Pi #3200](https://github.com/earendil-works/pi/issues/3200) on upgrades and disable this package before enabling a built-in replacement.

Development requires Node `26.15.1` or later. Run offline checks (no provider login required):

```sh
npm ci --ignore-scripts
npm run check
pi-roam plugin check .
npm test
```

To test a local checkout, pass `.` or the repository path to `pi install`, `pi -e`, or `pi-roam plugin install`.

## References

- [Pi #3200](https://github.com/earendil-works/pi/issues/3200) (upstream native audio support)
- [Gemini multimodal function responses](https://ai.google.dev/gemini-api/docs/function-calling#multimodal)
- [Gemini audio](https://ai.google.dev/gemini-api/docs/audio)
- [Vertex AI model restrictions](https://cloud.google.com/vertex-ai/generative-ai/docs/multimodal/function-calling#mm-fr)
- [OpenAI audio understanding](https://developers.openai.com/api/docs/guides/audio-understanding)
