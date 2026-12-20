// Antigravity has no voice seat. Replaces buzz-app's goose voice module, whose
// audio worklet file Plugin API v1 (one JS module, no assets) cannot ship.
import type { openVoice as GooseOpenVoice } from "@buzz/bundled/goose/voice";

export const TRANSCRIPT_QUIET_MS = 1_000;
export const VOICE_STOP_TIMEOUT_MS = 30_000;

export async function seatBound<T>(request: Promise<T>, late: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    request,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(late)), VOICE_STOP_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

export const openVoice: typeof GooseOpenVoice = () =>
  Promise.reject(new Error("Antigravity agents have no voice."));
