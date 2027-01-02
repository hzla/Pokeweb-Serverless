import { unzipSync, zipSync } from "fflate";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectState } from "../pokeweb/projectStore";

// Drawing needs a ROM and a browser; what's tested is what the export does with what it gets.
const drawn = vi.fn(async (key: string) => {
  if (key === "items/2.png") throw new Error("no such item");
  return new Blob([key]);
});
const dispose = vi.fn();
vi.mock("../mastersheetViewer/assets", () => ({
  RENDER_VERSION: 9,
  RomAssetProvider: class {
    blob = drawn;
    dispose = dispose;
  },
}));
vi.mock("../mastersheetViewer/gameFonts", () => ({ gameFontFilesFor: async () => new Map([["fonts/gen5-text.ttf", new Uint8Array([1, 2]).buffer]]) }));
vi.mock("../pokeweb/vanillaWhite2Stats", () => ({ loadVanillaWhite2Stats: async () => ({ pokemon: {}, moves: {} }) }));
vi.mock("../pokeweb/mastersheetDocument", () => ({ buildMastersheetDocument: () => ({}) }));
const keys = ["items/1.png", "items/2.png", "fonts/gen5-text.ttf", "fonts/gen5-small.ttf"];
const fixture = {
  format: "mastersheet", version: 1, game: { base: "BW2" }, sheet: { title: "Pokémon <Test> 2", splits: [], pages: [] },
  trainers: { 42: { placements: [{ zoneId: 7, tileX: 8 }], party: [{ level: 10 }] } },
};
const sources = new Map<string, string>();
vi.mock("../mastersheetViewer/siteSources", () => ({ siteImageSources: () => async (key: string) => sources.get(key) ?? key }));
vi.mock("../pokeweb/mastersheetBundle", async () => ({
  ...(await vi.importActual<object>("../../packages/mastersheet/src/bundle")),
  buildMastersheetBundle: () => fixture,
  mastersheetBundleAssetKeys: () => keys,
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
    const files = unzipSync(zipMastersheetSite(site).bytes);
    const script = text(files["pokemon-test-2-mastersheet/mastersheet.js"]).trim();
    expect(script).toContain("var Mastersheet=");
    expect(script).not.toMatch(/[\r\n]|\/\*/u);
    const fonts = text(files["pokemon-test-2-mastersheet/fonts.css"]);
    expect(fonts).not.toContain("/*");
    expect(fonts).toContain('url("fonts/barlow-latin-400-normal.woff2")');
    const css = text(files["pokemon-test-2-mastersheet/mastersheet.css"]);
    expect(css.match(/\/\*.*?\*\//gsu)).toEqual([
      "/* ==================== tokens.css ==================== */",
      "/* ==================== base.css ==================== */",
      "/* ==================== skin-gen5.css ==================== */",
    ]);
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


describe("updating a website ZIP", () => {
  const rom = new Uint8Array(4);
  const update = (previousZip: Uint8Array) => buildMastersheetSite(project, rom, { previousZip });
  beforeEach(() => {
    keys.splice(0, keys.length, "items/1.png", "pokemon/1-0.png", "scenes/trainer-42.webp", "maps/zone-7.webp", "maps/zone-8.webp");
    fixture.trainers[42].party[0].level = 10;
    fixture.trainers[42].placements[0].tileX = 8;
    sources.clear();
    drawn.mockClear();
  });

  it("updates both data files, keeps CSS bytes and reuses every image after a team edit", async () => {
    const site = await buildMastersheetSite(project, rom);
    const css = Uint8Array.of(239, 187, 191, 47, 42, 32, 42, 47, 13, 10);
    site.files["custom.css"] = css;
    site.files["mastersheet.js"] = new TextEncoder().encode("untrusted");
    site.files["extra.js"] = site.files["mastersheet.js"];
    fixture.trainers[42].party[0].level = 75;
    drawn.mockClear();
    const result = await update(zipMastersheetSite(site).bytes);
    expect(drawn).not.toHaveBeenCalled();
    expect(result.update).toEqual({ reused: 5, legacy: false });
    expect(result.files["custom.css"]).toEqual(css);
    expect(result.files["extra.js"]).toBeUndefined();
    expect(text(result.files["mastersheet.js"])).not.toBe("untrusted");
    const json = text(result.files["mastersheet.json"]);
    expect(JSON.parse(json).trainers[42].party[0].level).toBe(75);
    expect(text(result.files["mastersheet.data.js"])).toBe(`window.mastersheetData = ${json};\n`);
    const files = unzipSync(zipMastersheetSite(result).bytes);
    for (const key of keys) expect(files[`pokemon-test-2-mastersheet/img/${key}`]).toEqual(site.files[`img/${key}`]);
  });

  it("redraws only changed, missing, damaged or new images, then accepts its own output", async () => {
    const site = await buildMastersheetSite(project, rom);
    delete site.files["img/items/1.png"];
    site.files["img/maps/zone-7.webp"] = Uint8Array.of(0);
    sources.set("pokemon/1-0.png", "new palette");
    keys.pop();
    keys.push("icons/1-0.png");
    drawn.mockClear();
    const result = await update(zipSync(site.files));
    expect(drawn.mock.calls.flat().sort()).toEqual(["icons/1-0.png", "items/1.png", "maps/zone-7.webp", "pokemon/1-0.png"]);
    expect(result.files["img/maps/zone-8.webp"]).toBeUndefined();
    expect(JSON.parse(text(result.files["mastersheet.json"])).assets.keys).toEqual(keys);
    drawn.mockClear();
    await update(zipMastersheetSite(result).bytes);
    expect(drawn).not.toHaveBeenCalled();
  });

  it("updates older ZIPs and refreshes a moved trainer and the affected map", async () => {
    const site = await buildMastersheetSite(project, rom);
    delete site.files["mastersheet.assets.json"];
    fixture.trainers[42].placements[0].tileX++;
    drawn.mockClear();
    const result = await update(zipMastersheetSite(site).bytes);
    expect(result.update).toEqual({ reused: 3, legacy: true });
    expect(drawn.mock.calls.flat().sort()).toEqual(["maps/zone-7.webp", "scenes/trainer-42.webp"]);
  });

  it("rejects invalid, ambiguous, unsafe and mismatched ZIPs", async () => {
    const { files } = await buildMastersheetSite(project, rom);
    const json = files["mastersheet.json"];
    await expect(update(rom)).rejects.toThrow(/ZIP/u);
    await expect(update(zipSync({ "a/mastersheet.json": json, "b/mastersheet.json": json }))).rejects.toThrow(/one mastersheet/u);
    await expect(update(zipSync({ ...files, "../custom.css": rom }))).rejects.toThrow(/ZIP/u);
    const other = new TextEncoder().encode(text(json).replace("BW2", "BW"));
    await expect(update(zipSync({ ...files, "mastersheet.json": other }))).rejects.toThrow(/different game/u);
  });
});
