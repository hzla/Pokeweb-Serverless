import { zipSync } from "fflate";
import { assetKeys } from "../../packages/mastersheet/src/assetKeys";
import { buildMastersheetDocument } from "../pokeweb/mastersheetDocument";
import { buildMastersheetBundle, mastersheetBundleAssetKeys, mastersheetBundleJson, mastersheetBundleScript, type MastersheetBundle } from "../pokeweb/mastersheetBundle";
import type { ProjectState } from "../pokeweb/projectStore";
import { loadVanillaWhite2Stats } from "../pokeweb/vanillaWhite2Stats";
import { RomAssetProvider } from "./assets";
import { gameFontFilesFor } from "./gameFonts";

/**
 * A mastersheet as a website: the renderer (packages/mastersheet), the sheet's bundle, and every image it can show,
 * drawn from the ROM. It works from any web host and opened straight from disk, and never holds the ROM itself.
 *
 *   index.html            the page; loads what's below
 *   custom.css            empty, for the author's own styles
 *   mastersheet.js, .css, fonts.css, fonts/    the renderer
 *   mastersheet.data.js   the bundle as a script, since a page on disk can't fetch files
 *   mastersheet.json      the same bundle, for pages that do fetch
 *   img/                  the images and the game's fonts, by asset key
 */

export type SiteExportOptions = {
  /** Called as images are made: how many of how many. */
  onProgress?(done: number, total: number): void;
  signal?: AbortSignal;
};

export type SiteExport = {
  title: string;
  files: Record<string, Uint8Array>;
  /** Images this ROM doesn't have or that couldn't be drawn. The sheet shows without them. */
  missing: string[];
};

/** Sprites are quick and mostly wait on the PNG encoder, so a few go at once; maps take their turn on one renderer. */
const IMAGES_AT_ONCE = 8;

/** Every file of the exported site. `romBytes` is the ROM the project was opened from, which the images come from. */
export async function buildMastersheetSite(source: ProjectState, romBytes: Uint8Array, options: SiteExportOptions = {}): Promise<SiteExport> {
  // A copy, so the ROM's bytes don't get saved along with the editor's project.
  const project: ProjectState = { ...source, originalRomBytes: romBytes };
  const document = buildMastersheetDocument(project);
  const vanilla = project.session.baseRom === "BW2" ? await loadVanillaWhite2Stats() : undefined;
  const bundle = buildMastersheetBundle(project, { document, vanilla });
  const { images, missing } = await drawImages(project, bundle, options);
  const site = { ...bundle, assets: { keys: Object.keys(images) } };

  const { text, base64 } = await import("virtual:mastersheet-library");
  const encoder = new TextEncoder();
  const files: Record<string, Uint8Array> = {
    "index.html": encoder.encode(indexHtml(bundle.sheet.title)),
    "custom.css": encoder.encode(CUSTOM_CSS),
  };
  for (const [name, content] of Object.entries(text)) files[name] = encoder.encode(content);
  for (const [name, content] of Object.entries(base64)) files[name] = Uint8Array.from(atob(content), (letter) => letter.charCodeAt(0));
  files["mastersheet.data.js"] = encoder.encode(mastersheetBundleScript(site));
  files["mastersheet.json"] = encoder.encode(mastersheetBundleJson(site));
  for (const [key, bytes] of Object.entries(images)) files[`img/${key}`] = bytes;
  return { title: bundle.sheet.title, files, missing };
}

async function drawImages(project: ProjectState, bundle: MastersheetBundle, { onProgress, signal }: SiteExportOptions) {
  const keys = mastersheetBundleAssetKeys(bundle);
  const assets = new RomAssetProvider(project, bundle);
  const fonts = await gameFontFilesFor(project, mastersheetBundleJson(bundle));
  const drawn = new Map<string, Uint8Array>();
  let next = 0;
  let done = 0;
  const work = async () => {
    while (next < keys.length) {
      signal?.throwIfAborted();
      const key = keys[next++]!;
      try {
        const font = fonts.get(key);
        if (!font && key.startsWith("fonts/")) throw new Error("This ROM's fonts couldn't be read.");
        drawn.set(key, new Uint8Array(font ?? await (await assets.blob(key)).arrayBuffer()));
      } catch (error) {
        console.info(`The export leaves out ${key}:`, error);
      }
      // Canceled while this one was drawn: say nothing more.
      signal?.throwIfAborted();
      onProgress?.(++done, keys.length);
    }
  };
  try {
    await Promise.all(Array.from({ length: IMAGES_AT_ONCE }, work));
  } finally {
    assets.dispose();
  }
  // In the bundle's order, so two exports of one sheet are alike.
  const images: Record<string, Uint8Array> = {};
  for (const key of keys) if (drawn.has(key)) images[key] = drawn.get(key)!;
  return { images, missing: keys.filter((key) => !drawn.has(key)) };
}

/** The site as a zip, in a folder of its own. */
export function zipMastersheetSite(site: SiteExport): { name: string; bytes: Uint8Array } {
  const folder = `${siteFolder(site.title)}-mastersheet`;
  const entries: Parameters<typeof zipSync>[0] = {};
  for (const [name, bytes] of Object.entries(site.files)) {
    // Images and web fonts are compressed already.
    entries[`${folder}/${name}`] = [bytes, { level: /\.(?:png|webp|woff2)$/u.test(name) ? 0 : 6 }];
  }
  return { name: `${folder}.zip`, bytes: zipSync(entries) };
}

/** "Cascade White 2" → "cascade-white-2": letters every host and file system takes. */
function siteFolder(title: string): string {
  return title.normalize("NFKD").replace(/[̀-ͯ]/gu, "").toLowerCase().replace(/[^a-z0-9]+/gu, "-").replace(/^-+|-+$/gu, "") || "pokemon";
}

function indexHtml(title: string): string {
  const name = title.replace(/[&<>"]/gu, (letter) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[letter]!);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="color-scheme" content="dark" />
    <title>${name} mastersheet</title>
    <link rel="icon" href="img/${assetKeys.dexTab}" />
    <link rel="stylesheet" href="mastersheet.css" />
    <link rel="stylesheet" href="custom.css" />
    <style>
      body { margin: 0; background: #202020; }
    </style>
  </head>
  <body>
    <div id="mastersheet"></div>
    <script src="mastersheet.data.js"></script>
    <script src="mastersheet.js"></script>
    <script>
      Mastersheet.mount(document.getElementById("mastersheet"), { bundle: window.mastersheetData, assets: "img/" });
    </script>
  </body>
</html>
`;
}

const CUSTOM_CSS = `/*
 * Your own styles for this mastersheet. They win over mastersheet.css as you write them, no !important needed.
 *
 * Most looks are variables, listed at the top of mastersheet.css. Every part also has a class of its own: pick it in
 * your browser's inspector to see its name. For example:
 *
 *   .msv { --msv-fight: #c0392b; }
 *   .msv-trainer__name { letter-spacing: 1px; }
 *
 * Exporting again from Pokeweb writes this file empty, so keep a copy.
 */
`;
