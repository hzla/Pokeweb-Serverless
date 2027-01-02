import { unzipSync } from "fflate";
import { readMastersheetBundle, type MastersheetBundle, type MsPlacement } from "../../packages/mastersheet/src/bundle";

export const SITE_MANIFEST = "mastersheet.assets.json";
export const MAX_SITE_BYTES = 128 * 1024 * 1024;

export type ImageStamp = { source: string; file: string };
export type SiteManifest = { version: 1; images: Record<string, ImageStamp> };

export type PreviousSite = {
  css?: Uint8Array;
  legacy: boolean;
  reuse(key: string, source: string): Promise<{ bytes: Uint8Array; file: string } | undefined>;
};

export async function fingerprint(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function placementData({ zoneId, npcIndex, tileX, tileZ, height, direction, objCode }: MsPlacement) {
  return [zoneId, npcIndex, tileX, tileZ, height, direction, objCode];
}

// Before the manifest, only trainer placement changes were recorded in the ZIP.
// Refresh the old and new maps too, since the top-down view includes NPCs.
function legacyChanges(before: MastersheetBundle, after: MastersheetBundle): Set<string> {
  const changed = new Set<string>();
  for (const id of new Set([...Object.keys(before.trainers), ...Object.keys(after.trainers)])) {
    const old = before.trainers[Number(id)]?.placements ?? [];
    const next = after.trainers[Number(id)]?.placements ?? [];
    if (JSON.stringify(old.map(placementData)) === JSON.stringify(next.map(placementData))) continue;
    changed.add(`scenes/trainer-${id}.webp`);
    for (const placement of [...old, ...next]) changed.add(`maps/zone-${placement.zoneId}.webp`);
  }
  return changed;
}

/** Read only data, CSS and images. Never execute or republish scripts from an attached ZIP. */
export function readPreviousSite(zip: Uint8Array, current: MastersheetBundle): PreviousSite {
  if (zip.length > MAX_SITE_BYTES) throw new Error("Choose a website ZIP under 128 MB.");
  let size = 0;
  const names = new Set<string>();
  const roots: string[] = [];
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip, { filter: ({ name, originalSize }) => {
      if (name.startsWith("__MACOSX/") || name.endsWith("/")) return false;
      if (name.startsWith("/") || /[\\:\0]/u.test(name) || name.split("/").some((part) => part === ".." || part === "." || !part)) throw new Error();
      if (!/(?:^|\/)(?:mastersheet\.(?:assets\.)?json|custom\.css|img\/[\w-]+\/[\w-]+\.(?:png|webp))$/u.test(name)) return false;
      if (names.has(name) || (size += originalSize) > MAX_SITE_BYTES || names.size >= 20000) throw new Error();
      names.add(name);
      if (name === "mastersheet.json" || name.endsWith("/mastersheet.json")) roots.push(name.slice(0, -"mastersheet.json".length));
      return true;
    } });
  } catch {
    throw new Error("Can't read this ZIP. Choose a valid Mastersheet website export.");
  }
  if (roots.length !== 1) throw new Error("Choose a website ZIP containing one mastersheet.json.");
  const root = roots[0]!;
  const json = (name: string) => {
    try {
      return JSON.parse(new TextDecoder().decode(files[root + name]));
    } catch {
      throw new Error(`Can't read ${name} in the website ZIP.`);
    }
  };
  const before = readMastersheetBundle(json("mastersheet.json"));
  if (!before.game?.base || !before.trainers || !Array.isArray(before.assets?.keys)) throw new Error("This ZIP isn't a Mastersheet website export.");
  if (before.game.base !== current.game.base) throw new Error("This website was exported for a different game. Choose the matching ZIP.");
  const manifest: SiteManifest | undefined = files[root + SITE_MANIFEST] ? json(SITE_MANIFEST) : undefined;
  if (files[root + SITE_MANIFEST] && (manifest?.version !== 1 || !manifest.images)) {
    throw new Error("Unsupported website image manifest.");
  }
  const changed = manifest ? undefined : legacyChanges(before, current);
  return {
    css: files[root + "custom.css"],
    legacy: !manifest,
    async reuse(key, source) {
      const bytes = files[root + "img/" + key];
      if (!bytes?.length || changed?.has(key)) return;
      const stamp = manifest?.images[key];
      if (manifest && stamp?.source !== source) return;
      const file = await fingerprint(bytes);
      if (!manifest || stamp?.file === file) return { bytes, file };
    },
  };
}
