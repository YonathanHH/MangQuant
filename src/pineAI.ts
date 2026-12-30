import { invoke } from "@tauri-apps/api/core";
import { compilePine } from "./pine";

export type Inference = {
  id: number;
  endpoint: string;
  model: string;
  name: string;
};
export function destination(profile: Inference) {
  return {
    id: profile.id,
    destination: profile.endpoint,
    model: profile.model,
  };
}
export async function pineDraft(
  profile: Inference,
  instruction: string,
  source: string,
) {
  const reply = await invoke<string>("ai_pine", {
    ...destination(profile),
    instruction,
    source,
  });
  const raw = reply.trim();
  const script =
    raw
      .match(/^```(?:pine|pinescript|pine script)?\s*\n([\s\S]*?)\n```$/i)?.[1]
      ?.trim() ?? raw;
  if (script === "UNSUPPORTED")
    throw Error(
      "This request needs features outside the supported price overlays.",
    );
  compilePine(script);
  return script;
}
