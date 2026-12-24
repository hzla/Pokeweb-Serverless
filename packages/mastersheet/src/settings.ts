/**
 * The reader's own settings, kept in this browser (localStorage) and shown as classes on the sheet (.msv.-font-menlo,
 * .msv.-text-large), whose sizes and fonts are in css/tokens.css. The settings panel (app.ts) lists them; a new setting
 * adds a field here, a default, and a section there.
 *
 *   font      "game"    the game's own fonts (fonts/gen5-*.ttf, which Pokeweb draws from the ROM), at 1.5× their pixel size
 *             "barlow"  Barlow, the editor's font, at sizes that suit it
 *             "menlo"   Menlo, the monospace font that comes with macOS (DejaVu Sans Mono, bundled, elsewhere)
 *   textSize  how large all text is, as a step from the usual size (24px game font, 18px Barlow, 16px Menlo)
 */
export type ViewerFont = "game" | "barlow" | "menlo";

export const TEXT_SIZES = [
  { id: "small", label: "Small" },
  { id: "medium", label: "Medium" },
  { id: "large", label: "Large" },
  { id: "larger", label: "Larger" },
] as const;

export type ViewerTextSize = (typeof TEXT_SIZES)[number]["id"];

export type ViewerSettings = { font: ViewerFont; textSize: ViewerTextSize };

const STORAGE_KEY = "pokeweb.mastersheetViewer.settings";
/** A first visit reads in the monospace font (Menlo on a Mac, the bundled DejaVu Sans Mono elsewhere). */
const DEFAULTS: ViewerSettings = { font: "menlo", textSize: "medium" };

let current: ViewerSettings | undefined;
export function viewerSettings(): ViewerSettings {
  current ??= readSettings();
  return { ...current };
}

export function updateViewerSettings(change: Partial<ViewerSettings>): ViewerSettings {
  current = { ...viewerSettings(), ...change };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Storage can be blocked (private windows, site data off); the choice then lasts until the page closes.
  }
  return { ...current };
}

/** Shows the settings on a sheet's outermost element. Without the game's fonts, the game font shows as Barlow. */
export function applyViewerSettings(shell: HTMLElement, gameFonts = true): void {
  const settings = viewerSettings();
  const font = settings.font === "game" && !gameFonts ? "barlow" : settings.font;
  for (const name of ["barlow", "menlo"]) shell.classList.toggle(`-font-${name}`, font === name);
  for (const size of TEXT_SIZES) shell.classList.toggle(`-text-${size.id}`, size.id !== "medium" && size.id === settings.textSize);
}

function readSettings(): ViewerSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null") as Partial<ViewerSettings> | null;
    return {
      font: saved?.font === "game" || saved?.font === "barlow" || saved?.font === "menlo" ? saved.font : DEFAULTS.font,
      textSize: TEXT_SIZES.find((size) => size.id === saved?.textSize)?.id ?? DEFAULTS.textSize,
    };
  } catch {
    return { ...DEFAULTS };
  }
}
