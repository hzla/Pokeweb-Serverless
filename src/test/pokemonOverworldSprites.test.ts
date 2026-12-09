import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { equalBytes, readU16, writeU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import gen5Manifest from "../assets/following/gen5-followers.json";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { buildGen5FollowerArchives, readFollowerSpriteBank, FOLLOWER_INSTALL_PATH } from "../pokeweb/followingPokemonProject";
import { romFixtureExists } from "./romFixtures";
import { FOLLOWING_ABI, FOLLOWING_CODE_BASE, FOLLOWING_STOCK_ROWS, encodeFollowerFrames, readFollowerStockAppearances, type FollowerAssetEntry } from "../pokeweb/followingPokemonModel";
import { expandPokemonFieldAppearances, importPokemonOverworldSprite, installPokemonOverworldSprites } from "../pokeweb/pokemonOverworldSprites";

describe("Pokémon overworld sprite mappings", () => {
  const black2 = new URL("../../../cleanblack2.nds", import.meta.url);
  it.runIf(romFixtureExists(black2))("keeps custom form and gender keys when reusing bundled field art", () => {
    const rom = new NintendoDSRom(readFileSync(black2), { fileData: "view" });
    const personal = new NARC(rom.getFileByName("a/0/1/6"));
    personal.files[521][32] = 2;   // Extra form on a slot with distinct male and female sprites.
    personal.files[576][18] = 255; // Genderless slot with shared male/female bundled artwork.
    const fieldResources = rom.getFileByName("a/0/4/8");
    const stockCount = new NARC(fieldResources).files.length;
    const bundled = readFileSync(new URL("../assets/following/gen5-followers.narc", import.meta.url));
    const { registry } = buildGen5FollowerArchives(personal.save(), rom.getFileByName("a/2/0/8"),
      rom.getFileByName("a/0/4/7"), fieldResources, bundled);
    for (const species of [521, 576]) {
      const entries = registry.entries.filter(entry => entry.key.species === species);
      expect(entries).toHaveLength(species === 521 ? 8 : 2);
      for (const entry of entries) {
        const { form, gender, shiny } = entry.key;
        const source = gen5Manifest.appearances.find(item => item.species === species && item.form === 0 &&
          item.gender === (species === 576 ? 0 : gender) && item.shiny === shiny);
        expect(entry.resourceId).toBe(stockCount + source!.member);
        expect(entry.placeholder).toBe(form === 1 || gender === 2);
        if (species === 576) expect(gender).toBe(2);
      }
    }
  });

  it.runIf(romFixtureExists(black2))("exports a standalone import over an existing grotto appearance", async () => {
    vi.stubGlobal("fetch", async (url: URL) => new Response(new Uint8Array(readFileSync(url))));
    try {
      const original = new Uint8Array(readFileSync(black2));
      const project = await loadProjectFromRomBytes(original, "black2.nds", { selectedNarcs: [] });
      const rom = new NintendoDSRom(original, { fileData: "view" });
      await installPokemonOverworldSprites(project);
      const before = readFollowerSpriteBank(project, rom);
      const stockRows = readFollowerStockAppearances(rom.getFileByName("a/2/0/8"));
      const species = 429, form = 0;
      expect(stockRows.some(row => row.species === species && row.form === form)).toBe(true);
      const rgba = new Uint8Array(64 * 64 * 4);
      rgba.set([255, 0, 0, 255], 4 * (32 * 64 + 32));
      const frames = Array.from({ length: 8 }, () => ({ width: 64, height: 64, rgba }));
      const art = encodeFollowerFrames(frames, new Uint8Array(readFileSync(new URL("../assets/following/template-64-8.btx", import.meta.url))));
      const staged = project.fileSystem;
      await expect(importPokemonOverworldSprite(project, species, 99, art)).rejects.toThrow(/species and form/);
      expect(project.fileSystem).toBe(staged);
      await importPokemonOverworldSprite(project, species, form, art);
      await importPokemonOverworldSprite(project, species, form, art);
      const result = new NintendoDSRom(await exportModifiedRom(project), { fileData: "view" });
      expect(result.filenames.idOf(FOLLOWER_INSTALL_PATH)).toBeUndefined();
      const saved = readFollowerSpriteBank({ ...project, fileSystem: undefined }, result);
      expect(saved.resourceFiles).toHaveLength(before.resourceFiles.length + 1);
      expect(before.resourceFiles.every((file, i) => equalBytes(file, saved.resourceFiles[i]))).toBe(true);
      const codes = new Set<number>();
      for (const [index, entry] of saved.registry.entries.entries()) {
        if (entry.key.species === species && entry.key.form === form && !entry.key.shiny) {
          expect(entry).toMatchObject({ resourceId: before.resourceFiles.length, size: 64, animationProfile: "pokemon-asymmetric", placeholder: false });
          expect(equalBytes(saved.resourceFiles[entry.resourceId], art)).toBe(true);
          codes.add(FOLLOWING_CODE_BASE + entry.descriptorRow - FOLLOWING_STOCK_ROWS);
        } else expect(entry).toEqual(before.registry.entries[index]);
      }
      const rows = new NARC(result.getFileByName("a/2/0/8")).files[0];
      stockRows.forEach((row, i) => {
        const code = readU16(rows, i * 8 + 6);
        if (row.species === species && row.form === form) expect(codes.has(code)).toBe(true);
        else expect(code).toBe(row.code);
      });
    } finally { vi.unstubAllGlobals(); }
  });

  it("keeps native rows and adds only the missing non-shiny appearances", () => {
    const stock = new NARC();
    const data = new Uint8Array(620 * 8);
    const appearances = [
      [25, 0, 0, 4121],
      [1, 2, 0, 4096],
    ];
    appearances.forEach((row, index) => {
      row.forEach((value, field) => writeU16(data, index * 8 + field * 2, value));
    });
    stock.files = [data];
    const keys = [
      { species: 1, form: 0, gender: 0, shiny: false },
      { species: 25, form: 0, gender: 0, shiny: false },
      { species: 25, form: 0, gender: 1, shiny: false },
      { species: 574, form: 0, gender: 0, shiny: false },
      { species: 574, form: 0, gender: 1, shiny: false },
      { species: 574, form: 0, gender: 1, shiny: true },
      { species: 901, form: 1, gender: 2, shiny: false },
    ] as const;
    const entries: FollowerAssetEntry[] = keys.map((key, index) => ({
      key, descriptorRow: FOLLOWING_STOCK_ROWS + index, resourceId: index, size: 32, animationProfile: "pokemon-mirrored",
      offsets: [0, 0, 0], sideGap: 0, placeholder: false, source: "stock",
    }));
    const patched = new NARC(expandPokemonFieldAppearances(stock.save(), {
      runtimeAbi: FOLLOWING_ABI, entries, zones: [], descriptorCount: FOLLOWING_STOCK_ROWS + entries.length, resourceCount: entries.length,
    })).files[0];
    expect(patched.slice(0, data.length)).toEqual(data);
    const newRows = Array.from({ length: (patched.length - data.length) / 8 }, (_, i) =>
      Array.from({ length: 4 }, (_unused, field) => readU16(patched, data.length + i * 8 + field * 2)));
    expect(newRows).toEqual([
      [25, 1, 0, FOLLOWING_CODE_BASE + 2],
      [574, 0, 0, FOLLOWING_CODE_BASE + 3],
      [574, 1, 0, FOLLOWING_CODE_BASE + 4],
      [901, 2, 1, FOLLOWING_CODE_BASE + 6],
    ]);
  });
});
