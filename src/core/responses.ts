import { audioTool, type Batch, type Item, record } from "./wire.ts";

function hasAudio(parts: unknown) {
  return Array.isArray(parts) && parts.some(part => record(part) && part.type === "input_audio");
}

function followsResult(item: Item) {
  return item.type === "function_call_output" || item.type === "custom_tool_call_output" || item.type === "configuration_update";
}

export function responses(payload: Item, batch: Batch) {
  if (!Array.isArray(payload.input)) return;
  const input: unknown[] = payload.input;
  // Pi stores the Responses item ID alongside the wire call ID.
  const [callId, itemId] = batch.callId.split("|");
  let foundCall = false;
  let target: Item | undefined;
  for (const item of input) {
    if (!record(item) || hasAudio(item.output) || hasAudio(item.content) || item.type === "input_audio") return;
    // Sibling results and Pi's trailing configuration update can follow the result, not a new turn.
    if (target && !followsResult(item)) return;
    if (item.call_id !== callId) continue;
    if (item.type === "function_call") {
      if (foundCall || !audioTool(item.name)) return;
      if (itemId && item.id !== undefined && item.id !== itemId) return;
      foundCall = true;
    } else if (item.type === "function_call_output" && !target && item.output === batch.text) {
      target = item;
    } else return;
  }
  if (!target) return;
  const media = batch.audio.map(({ mime, data, rate }) => ({
    type: "input_audio", audio_url: `data:${mime};base64,${data}`,
    ...(rate && { format: { type: mime, sample_rate: rate } }),
  }));
  const output = [{ type: "input_text", text: batch.text }, ...media];
  return { ...payload, input: input.map(item => item === target ? { ...target, output } : item) };
}
