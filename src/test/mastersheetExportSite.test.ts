import { unzipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectState } from "../pokeweb/projectStore";

// Drawing needs a ROM and a browser; what's tested is what the export does with what it gets.
const drawn = vi.fn(async (key: string) => {
  if (key === "items/2.png") throw new Error("no such item");
  return new Blob([key]);
});
const dispose = vi.fn();
vi.mock("../mastersheetViewer/assets", () => ({
  RomAssetProvider: class {
    blob = drawn;
    dispose = dispose;
  },
}));
vi.mock("../mastersheetViewer/gameFonts", () => ({ gameFontFilesFor: async () => new Map([["fonts/gen5-text.ttf", new Uint8Array([1, 2]).buffer]]) }));
vi.mock("../pokeweb/vanillaWhite2Stats", () => ({ loadVanillaWhite2Stats: async () => ({ pokemon: {}, moves: {} }) }));
vi.mock("../pokeweb/mastersheetDocument", () => ({ buildMastersheetDocument: () => ({}) }));
vi.mock("../pokeweb/mastersheetBundle", async () => ({
  ...(await vi.importActual<object>("../../packages/mastersheet/src/bundle")),
  buildMastersheetBundle: () => ({ format: "mastersheet", version: 1, sheet: { title: "Pokémon <Test> 2", splits: [], pages: [] }, trainers: {} }),
  mastersheetBundleAssetKeys: () => ["items/1.png", "items/2.png", "fonts/gen5-text.ttf", "fonts/gen5-small.ttf"],
}));

const { buildMastersheetSite, zipMastersheetSite } = await import("../mastersheetViewer/exportSite");
const project = { session: { baseRom: "BW2" } } as unknown as ProjectState;
const text = (bytes: Uint8Array | undefined) => new TextDecoder().decode(bytes);

describe("mastersheet website export", () => {
  beforeEach(() => void drawn.mockClear());

  it("writes the page, the renderer, the sheet and the images that could be drawn", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const progress: number[] = [];
    const site = await buildMastersheetSite(project, new Uint8Array(4), { onProgress: (done) => void progress.push(done) });
    expect(Object.keys(site.files)).toEqual(expect.arrayContaining([
      "index.html", "custom.css", "mastersheet.js", "mastersheet.css", "fonts.css", "fonts/barlow-latin-400-normal.woff2", "mastersheet.data.js", "mastersheet.json", "img/items/1.png", "img/fonts/gen5-text.ttf",
    ]));
    expect(site.missing).toEqual(["items/2.png", "fonts/gen5-small.ttf"]);
    // the bundle says which images there are, so the page doesn't ask for the others
    expect(JSON.parse(text(site.files["mastersheet.json"])).assets.keys).toEqual(["items/1.png", "fonts/gen5-text.ttf"]);
    expect(text(site.files["index.html"])).toContain("<title>Pokémon &lt;Test&gt; 2 mastersheet</title>");
    expect(progress).toEqual([1, 2, 3, 4]);
    expect(dispose).toHaveBeenCalled();
    expect(project.originalRomBytes).toBeUndefined();
  });

  it("zips it in a folder named after the sheet", async () => {
    const zip = zipMastersheetSite({ title: "Pokémon <Test> 2", files: { "index.html": new Uint8Array([60]), "img/items/1.png": new Uint8Array([1]) }, missing: [] });
    expect(zip.name).toBe("pokemon-test-2-mastersheet.zip");
    expect(Object.keys(unzipSync(zip.bytes))).toEqual(["pokemon-test-2-mastersheet/index.html", "pokemon-test-2-mastersheet/img/items/1.png"]);
  });

  it("stops when canceled, without another word", async () => {
    const cancel = new AbortController();
    const progress: number[] = [];
    const site = buildMastersheetSite(project, new Uint8Array(4), { signal: cancel.signal, onProgress: (done) => { progress.push(done); cancel.abort(); } });
    await expect(site).rejects.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(progress).toEqual([1]);
  });
});
