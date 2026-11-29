import { describe, expect, it } from "vitest";
import { readU16, writeU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { FOLLOWING_ABI, FOLLOWING_CODE_BASE, FOLLOWING_STOCK_ROWS, type FollowerAssetEntry } from "../pokeweb/followingPokemonModel";
import { expandPokemonFieldAppearances } from "../pokeweb/pokemonOverworldSprites";

describe("Pokémon overworld sprite mappings", () => {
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
