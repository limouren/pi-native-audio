# Native audio

`listen({ path })` sends one approved recording to GPT-6.3 Astra through your active OpenAI Codex account. It uses the existing model request. It does not change providers, transcribe separately or change `read`.

## Enable listening in one session

1. In a trusted project session, select **OpenAI Codex** and **GPT-6.3 Astra**. Keep **Work** on the machine and **Read** in Coding tools enabled.
2. Open the **session's** Settings. Choose **+ New**, expand configuration if needed, and add **Listen to WAV files**. A person with Editor access must add it. Adding it in a parent workspace does not enable listening.
3. Ask the main agent to call `listen` once with a path relative to its current working folder, for example `out/hello-zh.wav`.
4. Check the path, folder, machine and provider in the approval request. Choose **Yes** only if the **entire WAV**, including metadata, may go to OpenAI. A session editor can approve. If the worker restarts while waiting, request a new listen and approve it again. Each call needs a new approval; a chat message does not grant access.
5. Remove **Listen to WAV files** from that session's Settings to turn it off.

Use 16-bit PCM WAV, mono or stereo, at most 30 seconds and 8 MiB. Use `/` between path components. The plugin rejects symbolic links and reads a bounded snapshot after approval. Do not use a folder where someone could swap files or directories during approval or reading. The machine API can pin an open file but cannot lock its parent directories.

**Prepared** does not mean **heard**. If the agent reports `NO AUDIO`, do not rely on a listening judgment. Check the account, model, permissions and file limits. A request over 16 MiB including history will not carry audio. Start a fresh request and approve the file again if needed.

The plugin holds the snapshot in worker memory for up to 60 seconds for matching request attempts. Tool history contains the path and preparation information, not the audio bytes. Pi's transport may keep a previous request in memory for WebSocket continuation. The plugin cannot control transport caches or OpenAI's retention.

## Synthetic diagnostic

Only in a disposable test copy, set `probeOnly` to `true` in `src/roam/worker.ts` before loading the plugin. This build replaces file listening with `audio_probe` for all agents in that test instance. It generates four seconds of noise and never reads a file.

Ask for one probe and the number of bursts and the one-based index of the burst before the longest internal gap. Compare the answer with `bursts` and `gapAfter` in the tool result details. `NO AUDIO` and provider errors are not successes. Remove the diagnostic build after testing.
