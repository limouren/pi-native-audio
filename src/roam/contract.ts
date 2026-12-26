import { bool, editor, obj, str } from "@earendil-works/pi-roam/v1";
import { audio } from "./plugin.ts";

export const messages = audio.messages({
  en: { title: "Listen to WAV files", use: "Request listening", approve: "Send audio to OpenAI Codex?" },
});

export const ListenKind = audio.thing("listen", {
  version: 1,
  make: { atLeast: editor, for: "people" },
  override: true,
  input: obj({}),
  ticks: { use: { label: messages.message("use"), atLeast: editor } },
});

export const SendWav = audio.request("send-wav", {
  version: 1,
  input: obj({ path: str(), folder: str(), machine: str(), provider: str() }),
  answer: obj({ allow: bool() }),
  answeredBy: { atLeast: editor },
  raisedBy: "agents",
  workerRaise: true,
  notice: false,
  title: messages.message("approve"),
  describe: ({ path, folder, machine, provider }) =>
    `Send ${JSON.stringify(path)} from ${JSON.stringify(folder)} (machine ${machine}) to GPT-6.3 Astra via OpenAI Codex (${provider})?`,
  waiting: "Waiting for a person to approve sending the WAV to OpenAI Codex",
});
