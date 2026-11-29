import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installCodeInjectionPatch } from "../pokeweb/codeInjectionInstall";
import { installSpeciesExpansion } from "../pokeweb/speciesExpansionModel";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { getPokemonCryInfo, importPokemonCryArchive } from "../pokeweb/pokemonCryModel";
import { dexEntryText, dexForms, dexImperialDimension, exportDexText, getDexPortrait, setDexDimension, setDexEntryText, setDexName } from "../pokeweb/pokedexEntries";
import { DEX_ROW, DEX_SCREEN, loadDexScreenAssets, renderDexInfoScreen } from "../pokeweb/pokedexGraphics";
import { copyDexFootprint, importDexFootprint, readDexFootprint } from "../pokeweb/pokedexFootprint";
import { dexRows, excludedFromRegionalCompletion, loadDexArchives, readDexWords, regionalDexResources, regionalDexRows, saveRegionalDex } from "../pokeweb/pokedexRoster";
import { regionalDexFile } from "../pokeweb/speciesExpansionIds";
import { romFixtureExists } from "./romFixtures";

afterEach(() => vi.unstubAllGlobals());

describe("regional Pokédex and plain-text exports", () => {
  it("retains the different completion exemptions in the two games", () => {
    expect(excludedFromRegionalCompletion("B", 494)).toBe(true);
    expect(excludedFromRegionalCompletion("B", 645)).toBe(true);
    expect(excludedFromRegionalCompletion("B2", 645)).toBe(false);
    expect(excludedFromRegionalCompletion("W2", 647)).toBe(true);
    expect(excludedFromRegionalCompletion("W", 1)).toBe(false);
    expect(dexImperialDimension("height", 7)).toBe("2'04\"");
    expect(dexImperialDimension("weight", 60)).toBe("13.2 lbs.");
  });

  for (const [game, name, count] of [["B", "black", 156], ["W", "white", 156], ["B2", "black2", 301], ["W2", "white2", 301]] as const) {
    const url = new URL(`../../../clean${name}.nds`, import.meta.url);
    it.skipIf(!romFixtureExists(url))(`exports and reopens the ${name} roster and entry edits`, async () => {
      vi.stubGlobal("fetch", async (input: URL) => new Response(new Uint8Array(await readFile(input))));
      const original = new Uint8Array(await readFile(url));
      const fileName = `clean${name}.nds`;
      const selectedNarcs = ["personal", "message_texts", "pokedex_search", "pokemon_footprints", "pokemon_form_footprints"] as const;
      const load = (data: Uint8Array) => loadProjectFromRomBytes(data, fileName, { selectedNarcs: [...selectedNarcs] });
      const project = await load(original);
      const regional = regionalDexResources(project);
      expect(regional.regional).toHaveLength(count);
      expect(regional.regional[0]).toBe(494);
      const stock = project.narcs.personal!.rawFiles[regionalDexFile(project)].slice();
      expect(await saveRegionalDex(project, regional.regional, original)).toBe(false);
      expect(project.narcs.personal!.dirty.size).toBe(0);
      expect(project.narcs.personal!.rawFiles[regionalDexFile(project)]).toEqual(stock);

      {
        const unchanged = new NintendoDSRom(await exportModifiedRom(project, { forDsi: false, preserveOriginalLength: false }), { fileData: "view" });
        for (const archive of ["personal", "message_texts", "pokedex_search", "pokemon_footprints", "pokemon_form_footprints"] as const) {
          const store = project.narcs[archive]!;
          const bytes = unchanged.files[unchanged.filenames.idOf(store.sourcePath)!];
          const loaded = new NARC(bytes).files;
          expect(loaded.length).toBe(store.rawFiles.length);
          expect(loaded.every((file, index) => file.length === store.rawFiles[index].length &&
            file.every((byte, offset) => byte === store.rawFiles[index][offset]))).toBe(true);
        }
      }

      await loadDexArchives(project);
      const [rotom, alternate] = dexForms(project, 479);
      const basePortrait = getDexPortrait(project, rotom);
      const formPortrait = getDexPortrait(project, alternate);
      expect(basePortrait).toMatchObject({ image: { width: 96, height: 96 }, thumbnail: false });
      expect(formPortrait).toMatchObject({ image: { width: 96, height: 96 }, thumbnail: false });
      expect(formPortrait?.image.pixels).not.toEqual(basePortrait?.image.pixels);
      const screens = await loadDexScreenAssets(project);
      if (game === "B2" || game === "W2") {
        expect(screens?.labels).toEqual({ height: "HT", weight: "WT" });
        for (const row of Object.values(screens!.list.rows)) expect(row).toMatchObject({ width: DEX_ROW.width, height: DEX_ROW.height });
        expect(screens!.list.rows.selected.pixels).not.toEqual(screens!.list.rows.normal.pixels);
        expect(screens!.background).toHaveLength(DEX_SCREEN.width * DEX_SCREEN.height * 4);
        const text = dexEntryText(project, game, 25);
        const value = (field: string) => text.find((line) => line.field === field)?.value ?? "";
        const entry = { number: "025", name: "Pikachu", category: value("category"), height: value("height"), weight: value("weight"), description: value("description"), types: [] };
        const stock = renderDexInfoScreen(screens!, entry);
        expect(stock.warnings).toEqual([]);
        expect(stock.rgba).not.toEqual(screens!.background);
        expect(renderDexInfoScreen(screens!, { ...entry, description: `${"W".repeat(40)}\\nTwo\\nThree\\nFour` }).warnings).toEqual([
          expect.stringMatching(/^Entry line 1 is \d+ px wide; 222 px fit\.$/u), "The entry has 4 lines; the box shows 3.",
        ]);
      } else expect(screens).toBeUndefined();
      const iconOnly = { ...project, narcs: { ...project.narcs, pokemon_sprites: undefined } };
      expect(getDexPortrait(iconOnly, rotom)).toMatchObject({ image: { width: 32, height: 32 }, thumbnail: true });

      const order = regional.regional.slice();
      [order[1], order[2]] = [order[2], order[1]];
      await saveRegionalDex(project, order, original);
      expect(project.codeInjection?.modules?.some(({ fileName }) => fileName.startsWith("PokewebRegionalDex"))).toBeFalsy();
      expect(regionalDexResources(project).order.filter((id) => order.includes(id))).toEqual(order);

      const draft = [494, 25, 1];
      await expect(saveRegionalDex(project, [25, 494], original)).rejects.toThrow("Victini");
      await saveRegionalDex(project, draft, original);
      expect(project.codeInjection?.modules?.some(({ fileName }) => fileName === `PokewebRegionalDex${game}.dll`)).toBe(true);
      expect(readDexWords(project.narcs.pokedex_search!.rawFiles[3])).toEqual(regional.installed);

      const form = dexForms(project, 25)[0];
      setDexName(project, form, "Éclair");
      const flavor = dexEntryText(project, game, 25).find(({ field }) => field === "description")!;
      setDexEntryText(project, flavor, "First line.\nSecond line.");
      setDexDimension(project, game, form, "height", "0.8");
      setDexDimension(project, game, form, "weight", "9.7");
      const skyShaymin = dexForms(project, 492)[1];
      expect((await getPokemonCryInfo(project, skyShaymin.personalId)).cryId).toBe(game === "B" || game === "W" ? 650 : 685);
      expect(readDexFootprint(project, 492, 1).shared).toBe(false);
      const donor = await getPokemonCryInfo(project, 1);
      await importPokemonCryArchive(project, 25, donor.bytes);
      expect(readDexFootprint(project, 25, 0).data.some((value) => value > 0)).toBe(true);
      copyDexFootprint(project, 25, 0, 1);
      expect(readDexFootprint(project, 25, 0).data).toEqual(readDexFootprint(project, 1, 0).data);
      const image = new Uint8ClampedArray(16 * 16 * 4);
      image.set([0, 0, 0, 255], (8 * 16 + 8) * 4);
      importDexFootprint(project, 25, 0, { width: 16, height: 16, data: image });
      expect(readDexFootprint(project, 25, 0).data.filter((_byte, index) => index % 4 === 3 && image[index] !== 0)[0]).toBe(255);

      const bytes = await exportModifiedRom(project, { forDsi: false, preserveOriginalLength: false });
      const reopened = await load(bytes);
      expect(regionalDexRows(dexRows(reopened)).map(({ species }) => species)).toEqual(draft);
      expect(regionalDexResources(reopened).order.slice(0, 3)).toEqual(draft);
      expect(dexRows(reopened)).toHaveLength(649);
      expect((await getPokemonCryInfo(reopened, 25)).bytes).toEqual(donor.bytes);
      expect(readDexFootprint(reopened, 25, 0).data).toEqual(readDexFootprint(project, 25, 0).data);
      const footprintFiles = reopened.narcs.pokemon_footprints!.rawFiles;
      expect(footprintFiles.slice(0, 5)).toEqual(project.narcs.pokemon_footprints!.rawFiles.slice(0, 5));
      expect(footprintFiles[6]).toEqual(project.narcs.pokemon_footprints!.rawFiles[6]);

      const search = reopened.narcs.pokedex_search!.rawFiles;
      expect(search[1][25]).toBe(4);
      expect(readDexWords(search[5]).indexOf(25)).toBeLessThan(readDexWords(search[5]).indexOf(1) + 100);
      expect(search[3]).toEqual(project.narcs.pokedex_search!.rawFiles[3]);
      const stockSearch = new NARC(new NintendoDSRom(original, { fileData: "view" }).files[project.narcs.pokedex_search!.fileId]);
      expect(readDexWords(search[6]).indexOf(25)).toBeLessThan(readDexWords(stockSearch.files[6]).indexOf(25));
      expect(readDexWords(search[7]).indexOf(25)).toBeGreaterThan(readDexWords(stockSearch.files[7]).indexOf(25));
      const base = new NintendoDSRom(original, { fileData: "view" });
      const exported = new NintendoDSRom(bytes, { fileData: "view" });
      const beforeStory = new NARC(base.files[base.filenames.idOf("a/0/0/3")!]);
      const afterStory = new NARC(exported.files[exported.filenames.idOf("a/0/0/3")!]);
      expect(afterStory.files[0]).toEqual(beforeStory.files[0]);

      const regionalText = exportDexText(reopened, game, "regional");
      const nationalText = exportDexText(reopened, game, "national");
      expect(regionalText).toMatch(/#000  Victini\n#001  Éclair\n#002  Bulbasaur/u);
      expect(regionalText).toContain("National #025  |  Regional #001");
      expect(regionalText).toContain("Height: 2'07\"  |  Weight: 21.4 lbs.");
      expect(regionalText).toContain("First line. Second line.");
      expect(nationalText).toMatch(/#001  Bulbasaur\n#002  Ivysaur/u);
      expect(nationalText).toContain("#025  Éclair");
    }, 90_000);
  }

  const expansionRom = new URL("../../../cleanwhite2.nds", import.meta.url);
  it.skipIf(!romFixtureExists(expansionRom))("preserves the edited regional order when Species Expansion grows", async () => {
    vi.stubGlobal("fetch", async (input: URL | Request | string) =>
      new Response(new Uint8Array(await readFile(new URL(input instanceof Request ? input.url : String(input))))));
    const source = new Uint8Array(await readFile(expansionRom));
    const selectedNarcs = ["personal", "message_texts", "pokedex_search"] as const;
    const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, "white2-dex.nds", { selectedNarcs: [...selectedNarcs] });
    const project = await load(source);
    await installSpeciesExpansion(project, (stage) => installCodeInjectionPatch(project, stage), [650]);
    const draft = [494, 687, 25, 1];
    await saveRegionalDex(project, draft, source);
    expect(regionalDexFile(project)).toBeGreaterThan(709);
    const firstExport = await exportModifiedRom(project, { forDsi: false, preserveOriginalLength: false });
    const reloaded = await load(firstExport);
    expect(readDexWords(reloaded.narcs.pokedex_search!.rawFiles[3]).slice(-2)).toEqual([649, 687]);
    expect(regionalDexResources(reloaded).order.slice(0, 4)).toEqual(draft);
    expect(exportDexText(reloaded, "W2", "regional")).toContain("National #650  |  Regional #001");
    await installSpeciesExpansion(reloaded, (stage) => installCodeInjectionPatch(reloaded, stage), [651]);
    expect(regionalDexResources(reloaded).order.slice(0, 4)).toEqual(draft);
    expect(readDexWords(reloaded.narcs.pokedex_search!.rawFiles[3]).slice(-3)).toEqual([649, 687, 688]);
  }, 90_000);
});
