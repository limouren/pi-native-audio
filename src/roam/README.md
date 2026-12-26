# Native audio

Let the main agent listen directly to audio files in its working folder. Audio goes straight to your selected model—no separate transcription, FFmpeg, or automatic provider switching.

## Use

1. Confirm that the session grants **Use** on your provider, **Work** on the machine, and **Read** in Coding tools.
2. Select a direct provider and supported model:
   - **Google** or **Google AI Ultra**: supported Gemini 3+ chat models
   - **Google Vertex AI**: Gemini 4 Carbon, Hydrogen, Neon, or Gemini Helium
   - **OpenAI Codex**: GPT-6.3 Astra
   - *(Radius, OpenRouter, and Antigravity ACP are not supported.)*
3. Ask the agent to listen to one or more project-relative files:
   - "Listen to `out/take.mp3`. When does the speaker pause?"
   - "Compare `a.wav` and `b.m4a` in one listen call. Which voice sounds clearer?"
   - "Listen to `mic.pcm` at 16000 Hz."

## Formats and limits

- **All routes**: WAV, MP3, M4A, WebM, Ogg.
- **Gemini extras**: FLAC, MPEG audio, Opus (plus AIFF and ADTS AAC on Google and Google AI Ultra).
- **Raw mono audio** *(give sample rate 8,000–48,000 Hz; one rate per batch)*: `.pcm` (signed 16-bit LE) on Astra; `.l16`, `.alaw`, `.mulaw` on Google AI Ultra.
- **Plugin caps**: 32 files per call, 37.5 MiB per file, 64 MiB per call.
- **Provider caps**: 20 MiB request on Google/Vertex AI; 100 MiB on Google AI Ultra (including history and Base64). On Astra: 20 min per clip, 50 MiB data URL (~37.5 MiB file), 64 MiB decoded audio per request.

If the model replies `NO AUDIO`, do not rely on its answer. Check your provider and limits, or try shorter clips in a fresh conversation.
