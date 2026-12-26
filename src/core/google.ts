import { audioTool, type Batch, type Item, record } from "./wire.ts";

function objects(value: unknown): Item[] | undefined {
  return Array.isArray(value) && value.every(record) ? value : undefined;
}

// Pi groups parallel GenerateContent results in a single user turn. Media belongs inside the selected result.
export function generateContent(payload: Item, batch: Batch) {
  const contents = objects(payload.contents);
  const request = contents?.at(-2);
  const reply = contents?.at(-1);
  if (!contents || request?.role !== "model" || reply?.role !== "user") return;
  const calls = objects(request.parts)?.map(p => p.functionCall).filter(record).filter(c => c.id === batch.callId);
  const parts = objects(reply.parts);
  if (calls?.length !== 1 || !audioTool(calls[0]?.name) || !parts) return;
  let target: Item | undefined;
  for (const part of parts) {
    const result = part.functionResponse;
    if (!record(result)) return;
    if (result.id !== batch.callId) continue;
    if (target || result.name !== calls[0]?.name || result.parts !== undefined || !record(result.response) ||
        result.response.error !== undefined || result.response.output !== batch.text) return;
    target = part;
  }
  if (!target || !record(target.functionResponse)) return;
  const media = batch.audio.map(({ mime, data }) => ({ inlineData: { mimeType: mime, data } }));
  const changed = { ...target, functionResponse: { ...target.functionResponse, parts: media } };
  const last = { ...reply, parts: parts.map(part => part === target ? changed : part) };
  return { ...payload, contents: [...contents.slice(0, -1), last] };
}

export function interactions(payload: Item, batch: Batch) {
  const input = objects(payload.input);
  if (!input) return;
  let call: Item | undefined;
  let target: Item | undefined;
  for (const step of input) {
    if (step.type === "function_call" && step.id === batch.callId) {
      if (call || !audioTool(step.name)) return;
      call = step;
    }
    if (call && step.type !== "function_result" && step.type !== "function_call") return;
    if (target && step.type !== "function_result") return;
    if (step.type !== "function_result" || step.call_id !== batch.callId) continue;
    if (!call || target || step.name !== call.name || step.is_error || step.result !== batch.text) return;
    target = step;
  }
  if (!target) return;
  const media = batch.audio.map(({ mime, data, rate }) => ({
    type: "audio", mime_type: mime, data, ...(rate && { sample_rate: rate, channels: 1 }),
  }));
  const result = [{ type: "text", text: batch.text }, ...media];
  return { ...payload, input: input.map(step => step === target ? { ...step, result } : step) };
}
