import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { romFixtureExists } from "./romFixtures";
import { SaveDocument } from "../pokeweb/save/document";
import { RomContext } from "../pokeweb/save/romContext";
import { detectProfile, owns } from "../pokeweb/save/profile";
import { PokemonStorage } from "../pokeweb/save/storage";
import { readBag, bagProblems } from "../pokeweb/save/bag";
import { openSaveContainer } from "../pokeweb/save/container";
import { buildCatalog } from "../pokeweb/save/flagCatalog";
import { EVENT_LAYOUTS } from "../pokeweb/save/eventWork";

const W2_SAVE = new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav", import.meta.url)));
const B2 = new URL("../../../cleanblack2.nds", import.meta.url);
const BW1 = new URL("../../../cleanblack.nds", import.meta.url);

describe("save editor with a ROM", () => {
  it.skipIf(!romFixtureExists(B2))("names a Black 2 / White 2 save's contents and finds no patches in a clean ROM", async () => {
    vi.stubGlobal("fetch", async (input: URL) => new Response(new Uint8Array(await readFile(input))));
    const rom = await RomContext.load(new Uint8Array(await readFile(B2)), "cleanblack2.nds");
    const doc = SaveDocument.open(W2_SAVE);
    const profile = detectProfile(doc, rom);
    expect(profile.mismatches).toEqual([]);
    expect(profile.notes.join(" ")).toMatch(/share a save format/u);
    expect(profile.romProfile).toBe("retail");
    expect(profile.readOnly).toBeUndefined();
    for (const id of ["itemExpansion", "trainingItems", "battleLog", "speciesExpansion", "following", "autorun", "quickActions", "fiveBox"] as const) {
      expect(profile.features[id].status, id).toBe("absent");
    }
    expect(owns(profile, "itemExpansion")).toBe(false);
    const party = new PokemonStorage(doc).party().filter(Boolean);
    expect(party.length).toBe(6);
    for (const pk of party) {
      expect(rom.isValidSpecies(pk!.species)).toBe(true);
      expect(rom.speciesName(pk!.species)).not.toMatch(/^Species/u);
      expect(rom.moveName(pk!.move(0))).not.toMatch(/^Move \d/u);
    }
    expect(rom.itemPocket(17)).toBe(1); // Potion
    expect(rom.itemPocket(328)).toBe(2); // TM01
    expect(rom.locationName(8)).toBe("Castelia City");
    const bag = readBag(doc, (item) => rom.itemPocket(item));
    expect(bagProblems(bag, (item) => rom.itemPocket(item), (item) => rom.knownItem(item)).filter((p) => p.blocking)).toEqual([]);
    expect(rom.trainerName(1)).toMatch(/\w/u);
    expect(rom.itemDescription(1)).toMatch(/catch any wild Pokémon/u);
    expect(rom.shortcutName(12)).toBe("Bag > Items");
    expect(rom.shortcutName(28)).toBe("Xtransceiver");

    const catalog = buildCatalog(rom, profile);
    expect(catalog.flags.length).toBe(EVENT_LAYOUTS.BW2.lastFlag);
    expect(catalog.works.length).toBe(EVENT_LAYOUTS.BW2.works);
    const count = (category: string) => catalog.flags.filter((e) => e.category === category).length;
    expect(count("trainers")).toBeGreaterThan(800);
    expect(count("items")).toBeGreaterThan(300);
    expect(count("fly")).toBeGreaterThan(20);
    expect(catalog.byFlag.get(EVENT_LAYOUTS.BW2.trainerBase + 1)!.label).toMatch(/^Beat /u);
    expect(catalog.flags.filter((e) => e.category === "fly").every((e) => !/^Arrived in Zone/u.test(e.label))).toBe(true);
  }, 120000);

  it.skipIf(!romFixtureExists(BW1))("reports a save from the other family", async () => {
    vi.stubGlobal("fetch", async (input: URL) => new Response(new Uint8Array(await readFile(input))));
    const rom = await RomContext.load(new Uint8Array(await readFile(BW1)), "cleanblack.nds");
    const profile = detectProfile(SaveDocument.open(W2_SAVE), rom);
    expect(profile.mismatches[0]).toMatch(/Open the ROM this save was made with/u);
    const bw1 = SaveDocument.open(openSaveContainer(new Uint8Array(readFileSync(new URL("../assets/testbattle/white.dsv", import.meta.url))), "white.dsv").raw);
    expect(detectProfile(bw1, rom).mismatches).toEqual([]);
  }, 120000);
});
