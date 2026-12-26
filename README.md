# Pi Audio

Use `listen` to send one approved WAV to GPT-6.3 Astra through the **OpenAI Codex** provider. It adds the actual recording to a tool result in the current conversation. It does not replace `read`, create a transcript, use a separate inference service, or change your selected provider.

## Pi coding agent

In Pi, sign in to **OpenAI Codex**. From the folder that contains your recording, start a one-off session:

```sh
pi -e "$HOME/pi-audio/src/coding-agent/extension.ts" \
  --model openai-codex/gpt-6.3-astra \
  --listen-file out/hello-zh.wav \
  -p 'Use listen once on out/hello-zh.wav. Transcribe what you hear in Traditional Chinese and mark uncertain syllables with timestamps.'
```

The flag authorizes one read of that exact relative path. It does not send the file until the tool is called. Use the same spelling in the prompt. An attempted read consumes the grant, even on a file error. To retry, start a fresh session with the flag. Omit the flag to disable listening. The local CLI reader supports Linux and macOS. To load the extension automatically, run `pi install "$HOME/pi-audio"`; undo with `pi remove "$HOME/pi-audio"`. Loading the extension does not grant file access.

## Pi Roam

Install the folder with `pi-roam plugin install "$HOME/pi-audio"` if it is not already listed. Choose **OpenAI Codex → GPT-6.3 Astra**, then add **Listen to WAV files** in that session's Settings. Ask the main agent to listen to the WAV. Verify the folder, machine and file before approving each send. Remove the setting to disable listening in the session. To uninstall, remove the folder source on the Plugins page. See [Roam setup](src/roam/README.md).

## Limits and privacy

- Use a trusted working folder. The plugin rejects traversal and symbolic links. Files or directories in a writable project can change during approval. The CLI also rejects hard links.
- Use 16-bit mono or stereo PCM in a RIFF/WAVE file. The limits are 30 seconds, 8 MiB per WAV, one recording per request, and 16 MiB for the serialized request including history. No automatic splitting or transcoding.
- Approval sends the entire WAV, including metadata, to OpenAI. Use is subject to your plan's limits. The plugin holds a snapshot for matching retries for at most 60 seconds. It stores no audio in tool details or conversation history. File paths, metadata and answers can remain in history. Transport caches, provider retention, and other extensions that inspect outbound requests are outside the plugin's control.
- A “Prepared WAV” result is not confirmation of receipt. If the answer is `NO AUDIO`, do not rely on an assessment. Check the provider and limits, then approve a fresh listen. A resumed conversation cannot replay the file from history.
- `openai/gpt-6.3-astra` with ChatGPT subscription sharing rejected audio in testing. Select `openai-codex/gpt-6.3-astra` explicitly. There is no automatic fallback.

## Verify

Tested with Pi coding agent and Pi Roam 1.12.0. For development, use Node 26.15.1 or later, then run `npm ci --ignore-scripts`, `npm run check`, `pi-roam plugin check .` and `npm test`. Offline tests do not need a login.

For a live CLI check, run this in a fresh session. It generates four seconds of synthetic noise and never opens a recording.

```sh
pi -ne -ns -np -nc -na --no-mcp --no-builtin-tools --no-session \
  -e "$HOME/pi-audio/src/coding-agent/extension.ts" \
  --model openai-codex/gpt-6.3-astra --audio-probe --mode json \
  -p 'Call audio_probe once. How many bursts are there? After which burst is the longest internal gap? Number from 1. If audio is absent, say NO AUDIO.'
```

Compare the reply with `bursts` and `gapAfter` in the tool execution details. Repeat without `--audio-probe` as a negative control. This verifies transport, not pronunciation accuracy.

## Compatibility

This adapter depends on the Codex request format in Pi 1.12.0. Recheck [upstream Pi #3200](https://github.com/earendil-works/pi/issues/3200) on upgrades. When both hosts support native audio **tool results**, repeat the blind and negative checks and verify approval and replay behavior. Disable this adapter before enabling a replacement.
