import { formatForPath, mimeForPath, needsSampleRate } from "./audio.ts";

export type AudioModel = { api: string; baseUrl: string; id: string; provider: string };
export type AudioRoute = "openai-codex" | "google" | "google-vertex" | "google-ai-ultra";
export const unsupportedModel =
  "Listen requires GPT-6.3 Astra on OpenAI Codex (openai-codex) or a supported Gemini 3+ model on a direct Google provider. " +
  "Radius, OpenRouter and ACP are not supported.";

const vertexModels = new Set(["gemini-4-carbon", "gemini-4-hydrogen", "gemini-4-neon", "gemini-helium"]);
const geminiChat = /^gemini-(?:3(?:\.\d+)?-(?:flash(?:-lite)?|pro)(?:-preview(?:-customtools)?)?|4-argon|(?:flash(?:-lite)?|pro)-latest)$/;

export function audioRoute(model: AudioModel | undefined): AudioRoute | undefined {
  if (!model) return;
  const { id, api, baseUrl } = model;
  if (id === "gpt-6.3-astra" && api === "openai-codex-responses" && baseUrl === "https://chatgpt.com/backend-api") {
    return "openai-codex";
  }
  // Vertex supports audio in function responses on fewer models than in ordinary prompts.
  if (api === "google-vertex" && baseUrl === "https://{location}-aiplatform.googleapis.com" && vertexModels.has(id)) {
    return "google-vertex";
  }
  if (!vertexModels.has(id) && !geminiChat.test(id)) return;
  if (baseUrl !== "https://generativelanguage.googleapis.com/v1beta") return;
  if (api === "google-generative-ai") return "google";
  if (api === "google-interactions") return "google-ai-ultra";
}

export function audioMime(route: AudioRoute, path: string) {
  const mime = mimeForPath(path);
  const format = formatForPath(path);
  if (route === "openai-codex") {
    if (!["wav", "mp3", "m4a", "webm", "ogg", "pcm"].includes(format)) {
      throw new Error("Astra accepts WAV, MP3, M4A, WebM, Ogg or raw PCM.");
    }
    return mime;
  }
  if (mime === "audio/pcm") throw new Error("Gemini requires a WAV container for little-endian PCM.");
  if (needsSampleRate(mime) && route !== "google-ai-ultra") {
    throw new Error("Raw L16 and G.711 require Google AI Ultra's Interactions API. Use WAV with GenerateContent.");
  }
  if (route === "google-vertex") {
    if (mime === "audio/opus") return "audio/ogg";
    if (mime === "audio/aiff" || mime === "audio/aac") throw new Error("Use WAV or FLAC instead of AIFF or ADTS AAC on Vertex AI.");
  }
  if (format === "mp3") return "audio/mp3";
  return mime === "audio/mp4" ? "audio/m4a" : mime;
}

export function googleRequestLimit(route: AudioRoute) {
  return (route === "google-ai-ultra" ? 100 : 20) * 1024 * 1024;
}
