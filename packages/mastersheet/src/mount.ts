import { mountViewer, type ViewerContext, type ViewerController } from "./app";
import type { AssetKey, AssetProvider } from "./assetKeys";
import { readMastersheetBundle, type MastersheetBundle } from "./bundle";

/**
 * Draws a mastersheet into a page:
 *
 *   const sheet = await Mastersheet.mount(document.querySelector("#mastersheet"), {
 *     bundle: "casc/mastersheet.json",
 *     assets: "casc/img/",
 *     css: ["casc.css"],
 *     isolate: true,
 *   });
 */
export type MountOptions = {
  /** The bundle, or the URL of its mastersheet.json. */
  bundle: MastersheetBundle | string;
  /** The folder with the sheet's images (each at its asset key: pokemon/3-0.png), or what hands out their URLs. */
  assets: string | AssetProvider;
  /** Stylesheets of your own, loaded after the sheet's. They win over it as written (css/mastersheet.css). */
  css?: string[];
  /**
   * Draw inside a shadow root, so the page's own stylesheets (Bootstrap's buttons and tables, say) can't reach the sheet
   * and the sheet's can't reach the page.
   */
  isolate?: boolean;
  /**
   * The sheet's own stylesheet. Without `isolate` the page usually links it itself, and this is left out. With it, it's
   * looked for beside this script (mastersheet.css, and fonts.css with it).
   */
  stylesheet?: string;
  /** Pokeweb's editor. */
  editing?: ViewerContext["editing"];
};

export type Mastersheet = ViewerController & {
  /** Takes the sheet off the page, with its listeners. */
  destroy(): void;
};

/** Where this script was loaded from, for finding its stylesheet. */
const scriptUrl = import.meta.url;

export async function mount(element: HTMLElement, options: MountOptions): Promise<Mastersheet> {
  const surface: HTMLElement | ShadowRoot = options.isolate ? element.shadowRoot ?? element.attachShadow({ mode: "open" }) : element;
  const root = document.createElement("div");
  const stylesheet = options.stylesheet ?? (options.isolate ? new URL("mastersheet.css", scriptUrl).href : undefined);
  const css = [...(stylesheet ? [stylesheet] : []), ...(options.css ?? [])].map(stylesheetLink);
  // Browsers ignore @font-face inside a shadow root: the fonts go on the page.
  const fonts = options.isolate && stylesheet ? addFonts(new URL("fonts.css", new URL(stylesheet, document.baseURI)).href) : undefined;
  surface.replaceChildren(...css, root);
  const listeners = new AbortController();
  try {
    const [bundle] = await Promise.all([
      typeof options.bundle === "string" ? loadBundle(options.bundle) : readMastersheetBundle(options.bundle),
      ...css.map(loaded),
    ]);
    const assets = typeof options.assets === "string" ? filesIn(options.assets, bundle.assets?.keys) : options.assets;
    const viewer = mountViewer(root, { bundle, assets, editing: options.editing, signal: listeners.signal });
    return {
      ...viewer,
      destroy() {
        listeners.abort();
        surface.replaceChildren();
        fonts?.remove();
      },
    };
  } catch (error) {
    surface.replaceChildren();
    fonts?.remove();
    throw error;
  }
}

/**
 * The images as files in a folder, each at its asset key. `keys` is what the folder has, when that's known (the bundle's
 * `assets.keys`): anything else is left out without asking the server for it.
 */
export function filesIn(folder: string, keys?: AssetKey[]): AssetProvider {
  const base = new URL(folder.endsWith("/") ? folder : `${folder}/`, document.baseURI);
  const made = keys && new Set(keys);
  return { url: async (key) => {
    if (made && !made.has(key)) throw new Error(`This mastersheet has no image ${key}.`);
    return new URL(key, base).href;
  } };
}

async function loadBundle(url: string): Promise<MastersheetBundle> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`The mastersheet couldn't be loaded from ${url} (${response.status}).`);
  return readMastersheetBundle(await response.json());
}

function stylesheetLink(href: string): HTMLLinkElement {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  return link;
}

/** Adds the sheet's fonts to the page; two sheets on a page each add their own link to the same file. */
function addFonts(href: string): HTMLLinkElement {
  const link = stylesheetLink(href);
  document.head.append(link);
  return link;
}

/** Resolves once a stylesheet is in, so the sheet doesn't show unstyled first. One that's missing is reported and skipped. */
function loaded(link: HTMLLinkElement): Promise<void> {
  return new Promise((resolve) => {
    link.addEventListener("load", () => resolve(), { once: true });
    link.addEventListener("error", () => {
      console.warn(`The stylesheet ${link.href} couldn't be loaded.`);
      resolve();
    }, { once: true });
  });
}
