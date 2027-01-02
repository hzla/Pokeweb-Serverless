/**
 * Experimental features (Mega Evolution, guided particles, Regional Forms, Species Expansion, UI screens,
 * cutscenes, field tours and the Balance Report) are developed with AI assistance. They are available locally and on
 * the hosted site once a visitor opens it with `?okWithAI=true`: the unlock is kept in the browser's storage until its
 * site data is cleared (`?okWithAI=0` or `?okWithAI=false` locks them again).
 *
 * Sample Maps uses the explicit unlock even on local hosts.
 * Features that need the local development server (opening a ROM by its file path, W2U sync) stay local-only: see
 * localRomBridge.ts.
 */
export const AI_FEATURES_PARAM = "okWithAI";
const STORAGE_KEY = "pokeweb.okWithAI";

export const AI_FEATURES_NOTICE = [
  "The patches you've unlocked were developed with AI assistance. They are still experimental and receiving updates as bug fixes are made.",
  "If you encounter bugs or compatibility issues with the below patches, pls request support in the pokeweb Discord. Please do not bother developers of other tools for debugging issues caused by these patches.",
].join("\n\n");

type Storage = Pick<globalThis.Storage, "getItem" | "setItem" | "removeItem">;

function currentLocation(): Partial<Location> | undefined {
  if (typeof window !== "undefined") return window.location;
  return typeof location === "undefined" ? undefined : location;
}
const currentHostname = (): string => currentLocation()?.hostname ?? "";
const currentSearch = (): string => currentLocation()?.search ?? "";
function currentStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined; // storage blocked
  }
}

export function isLocalPokewebHost(hostname = currentHostname()): boolean {
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname);
}

function paramValue(search: string): "true" | "false" | undefined {
  const params = new URLSearchParams(search);
  const value = (params.get(AI_FEATURES_PARAM) ?? params.get(AI_FEATURES_PARAM.toLowerCase()))?.toLowerCase();
  if (value === "0") return "false";
  return value === "true" || value === "false" ? value : undefined;
}

function storedUnlock(storage: Storage | undefined): boolean {
  try {
    return storage?.getItem(STORAGE_KEY) === "true";
  } catch {
    return false;
  }
}

/** Unlocked by the URL (this page load, even without storage) or by an earlier visit's. */
export function hasAiFeaturesUnlock(search = currentSearch(), storage = currentStorage()): boolean {
  const param = paramValue(search);
  return param ? param === "true" : storedUnlock(storage);
}

/** Explicit opt-out wins over both a stored unlock and the local default. */
export function canUseAiFeatures(hostname = currentHostname()): boolean {
  const param = paramValue(currentSearch());
  return param === undefined ? isLocalPokewebHost(hostname) || storedUnlock(currentStorage()) : param === "true";
}

/** Shared animation models also run in the offline ROM build tools, without a browser. */
export function requireAnimationAccess(): void {
  if (typeof window === "undefined" && typeof location === "undefined") return;
  if (!canUseAiFeatures()) throw new Error("Experimental animations are locked.");
}

/**
 * Applies `?okWithAI=true|false|0` at start-up. A new hosted unlock shows the notice and is kept in storage.
 * Returns what changed.
 */
export function applyAiFeaturesParam(
  { search = currentSearch(), storage = currentStorage(), hostname = currentHostname(), notify = (text: string) => window.alert(text) }:
    { search?: string; storage?: Storage; hostname?: string; notify?: (text: string) => void } = {},
): "unlocked" | "locked" | "unchanged" {
  const param = paramValue(search);
  if (!param) return "unchanged";
  const was = storedUnlock(storage);
  try {
    if (param === "true") storage?.setItem(STORAGE_KEY, "true");
    else storage?.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: the URL still unlocks this page load.
  }
  if (param === "false") return was ? "locked" : "unchanged";
  if (was) return "unchanged";
  if (!isLocalPokewebHost(hostname)) notify(AI_FEATURES_NOTICE);
  return "unlocked";
}
