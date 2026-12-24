import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { GMAX_MEGAS, hydrateMegaContentFromRoutes, isMegaRingSlotAvailable, MEGA_CONTENT, MEGA_RING_ITEM, UNIVERSAL_STONES } from "../pokeweb/megaContentModel";
import { megaClassOf } from "../pokeweb/megaEvolutionModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { detectSaveFormat, retailPocketItems } from "../pokeweb/itemSaveFormat";
import { rawSaveBytesFromDesmumeDsv } from "../pokeweb/testBattle";

const zip = new Uint8Array(readFileSync(new URL("../assets/mega/megaContent.zip", import.meta.url)));
const files = unzipSync(zip);

describe("Mega content package", () => {
  it("matches its manifest", () => {
    expect(createHash("sha256").update(zip).digest("hex")).toBe(MEGA_CONTENT.zipSha256);
  });

  it("has the 71 Megas of species 1-649, each with a stone or a move", () => {
    expect(MEGA_CONTENT.forms).toHaveLength(71);
    for (const form of MEGA_CONTENT.forms) {
      expect(form.species).toBeGreaterThan(0);
      expect(form.species).toBeLessThanOrEqual(649);
      expect(form.stats).toHaveLength(6);
      expect(form.types).toHaveLength(2);
      expect(Boolean(form.stone) !== Boolean(form.move)).toBe(true);
    }
    expect(MEGA_CONTENT.forms.find((form) => form.move)?.name).toBe("Mega Rayquaza");
    const charizardX = MEGA_CONTENT.forms.find((form) => form.key === "MEGA_CHARIZARD_X")!;
    expect(charizardX).toMatchObject({ species: 6, types: [9, 15], stats: [78, 130, 111, 100, 130, 85], stone: 659 });
  });

  it("gives every Mega a stone in the dedicated item range", () => {
    const stones = new Map(MEGA_CONTENT.stones.map((stone) => [stone.id, stone]));
    for (const form of MEGA_CONTENT.forms.filter((candidate) => candidate.stone)) {
      const stone = stones.get(form.stone!)!;
      expect(stone.forms).toContain(form.key);
      expect(stone.id).toBeGreaterThanOrEqual(657);
      expect(stone.id).toBeLessThanOrEqual(780);
    }
    expect(stones.get(659)?.name).toBe("Charizardite X");
  });

  it("recognizes a reloaded package only with all its standard stones and routes", () => {
    const items: string[] = [];
    items[MEGA_RING_ITEM] = "Mega Ring";
    for (const stone of MEGA_CONTENT.stones) items[stone.id] = stone.name;
    UNIVERSAL_STONES.forEach((stone, i) => items[740 + i] = stone.name);
    const routes = MEGA_CONTENT.forms.flatMap(({ species, stone }) =>
      stone ? [{ species, trigger: stone, sourceForm: 0, targetForm: 1 }] : []);
    items[762] = GMAX_MEGAS[0].stone;
    routes.push({ species: GMAX_MEGAS[0].species, trigger: 762, sourceForm: 0, targetForm: 2 });
    const project = { texts: { banks: { items } }, codeInjection: {
      megaEvolution: { routes, ringItem: MEGA_RING_ITEM, universalStones: 740 },
    } } as unknown as ProjectState;
    const config = project.codeInjection!.megaEvolution!;
    routes[0].sourceForm = 1;
    hydrateMegaContentFromRoutes(project);
    expect(config.content).toBeUndefined();
    routes[0].sourceForm = 0;
    const original = items[659];
    items[659] = "Custom";
    hydrateMegaContentFromRoutes(project);
    expect(config.content).toBeUndefined();
    items[659] = original;
    hydrateMegaContentFromRoutes(project);
    expect(config.content?.forms).toHaveLength(71);
    expect(config.content?.forms.at(-1)).toMatchObject({ key: GMAX_MEGAS[0].key, form: 2 });
    expect(config.content?.stones.at(-1)).toBe(762);
  });

  it("ships every file it references", () => {
    const referenced = [
      MEGA_CONTENT.animation.script, ...Object.values(MEGA_CONTENT.animation.particles), MEGA_CONTENT.genericStoneIcon,
      ...MEGA_CONTENT.stones.flatMap((stone) => stone.icon ? [stone.icon] : []),
    ];
    for (const name of referenced) expect(files[name], name).toBeDefined();
    for (const name of Object.keys(files).filter((key) => key.endsWith(".rgba"))) expect(files[name]).toHaveLength(32 * 32 * 4);
  });

  it("credits the Mega Evolution implementation, battle UI and animation", () => {
    expect(MEGA_CONTENT.credits.map((credit) => credit.name)).toEqual(["Dararo", "Hibiki"]);
  });
});

describe("Mega Ring", () => {
  it("recognizes a translated placeholder only on the unused retail record", () => {
    const record = new Uint8Array(36);
    record[13] = 2;
    record[15] = 4;
    for (const name of ["", "???", "Mega Ring", "？", "\\xFF1F"]) {
      expect(isMegaRingSlotAvailable(name, record, "")).toBe(true);
    }
    for (const name of ["?", "Custom Ring", "钥匙", "\\xFF1F Ring"]) {
      expect(isMegaRingSlotAvailable(name, record, "")).toBe(false);
    }
    expect(isMegaRingSlotAvailable("\\xFF1F", record, "A custom item.")).toBe(false);
    expect(isMegaRingSlotAvailable("\\xFF1F", record, "", 4)).toBe(false);
    expect(isMegaRingSlotAvailable("\\xFF1F", undefined, "")).toBe(false);
    record[2] = 1;
    expect(isMegaRingSlotAvailable("\\xFF1F", record, "")).toBe(false);
  });

  it("is in the Key Items of the bundled Black / White and Black 2 / White 2 test saves", () => {
    for (const [name, family] of [["test.sav", "BW2"], ["white.dsv", "BW1"]] as const) {
      const raw = rawSaveBytesFromDesmumeDsv(new Uint8Array(readFileSync(new URL(`../assets/testbattle/${name}`, import.meta.url))));
      expect(detectSaveFormat(raw, family), name).toBe("retail");
      expect(retailPocketItems(raw, family, 4), name).toContainEqual([MEGA_RING_ITEM, 1]);
    }
  });

  it("uses White2Upgrade's ID, an unused retail slot, and its icon", () => {
    expect(MEGA_RING_ITEM).toBe(124);
    expect(files[MEGA_CONTENT.genericStoneIcon]).toHaveLength(32 * 32 * 4);
  });
});

describe("G-Max Megas and universal stones", () => {

  it("includes 13 G-Max Megas with a G-class stone where the species has a Mega", () => {
    expect(GMAX_MEGAS).toHaveLength(13);
    expect(new Set(GMAX_MEGAS.map(({ species }) => species)).size).toBe(13);
    const hasMega = new Set(MEGA_CONTENT.forms.map((form) => form.species));
    for (const gmax of GMAX_MEGAS) {
      expect(megaClassOf(`${gmax.baseName}-Mega${gmax.iconOf ? "-G" : ""}`)).toBe(hasMega.has(gmax.species) ? 5 : 1);
      expect(gmax.stone.endsWith(" G")).toBe(hasMega.has(gmax.species));
      expect(gmax.stone.length).toBeLessThanOrEqual(16);
      if (gmax.iconOf) expect(files[MEGA_CONTENT.stones.find((stone) => stone.name === gmax.iconOf)!.icon!]).toBeTruthy();
    }
  });

  it("has a universal stone per class, Megite to Megite G, with descriptions that fit the bag", () => {
    expect(UNIVERSAL_STONES.map((stone) => stone.name)).toEqual(["Megite", "Megite X", "Megite Y", "Megite Z", "Megite G"]);
    for (const stone of UNIVERSAL_STONES) for (const line of stone.description.split("\\n")) expect(line.length).toBeLessThanOrEqual(34);
  });
});
