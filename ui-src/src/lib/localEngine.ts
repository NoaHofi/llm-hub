import type { LocalEngine } from "./types";

export const LOCAL_ENGINE_OPTIONS: readonly { readonly value: LocalEngine; readonly label: string }[] = [
  { value: "llama", label: "llama" },
];

export function engineBadgeLabel(engine: LocalEngine): string {
  return engine;
}

export function localEngineRoute(profile: string, model: string): string {
  return `/api/local/models/${encodeURIComponent(profile)}/${encodeURIComponent(model)}/engine`;
}

export function nextEngineSwitch(current: LocalEngine, next: string): LocalEngine | null {
  if (next === current) {
    return null;
  }
  if (next === "llama") {
    return next;
  }
  return null;
}
