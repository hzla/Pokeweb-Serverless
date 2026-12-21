import { convertSaveLayout } from "../pokeweb/save/conversion";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { convertSaveToExpanded, encodeSave, recoverSave, saveLayout } from "../pokeweb/itemSaveFormat";
import { buildSaveContainer, editedSaveName, openSaveContainer } from "../pokeweb/save/container";
import { BLOCKS, SaveDocument } from "../pokeweb/save/document";
import { decryptPk5, encryptPk5, Pk5, PK5_UNNAMED_RANGES } from "../pokeweb/save/pk5";
import { PokemonStorage } from "../pokeweb/save/storage";
import { bagProblems, isFree, readBag, RETAIL_POCKETS, setFree, writeBag } from "../pokeweb/save/bag";
import { EventWork, EVENT_LAYOUTS } from "../pokeweb/save/eventWork";
import { KLOG, LOG_CAPACITY, readBattleLog, writeBattleLog, type BattleRecord } from "../pokeweb/save/battleLog";
import { itemsForShortcut, readQuickActions, readYButton, shortcutForItem, writeQuickActions, writeYButton, Y_LAYOUTS } from "../pokeweb/save/cgear";
import { Trainer } from "../pokeweb/save/trainer";
import { Pokedex } from "../pokeweb/save/pokedex";
import { put16, put32, u16 } from "../pokeweb/save/bytes";

const W2_SAVE = new Uint8Array(readFileSync(new URL("../assets/testbattle/test.sav", import.meta.url)));
const BW1_DSV = new Uint8Array(readFileSync(new URL("../assets/testbattle/white.dsv", import.meta.url)));

/** Pockets as the retail save places its items, standing in for the ROM's item data in these tests. */
function pocketsOf(raw: Uint8Array, family: "BW1" | "BW2"): (item: number) => number | undefined {
  const bag = recoverSave(raw, saveLayout(family, "retail")).payloads[BLOCKS.bag];
  const map = new Map<number, number>();
  let at = 0;
  for (const [pocket, slots] of RETAIL_POCKETS) for (let i = 0; i < slots; i++, at += 4) { const item = u16(bag, at); if (item) map.set(item, pocket); }
  return (item) => map.get(item) ?? (item >= 640 && item < 1024 ? 0 : undefined);
}

function expandedW2(): Uint8Array {
  return convertSaveToExpanded(W2_SAVE, { family: "BW2", pocketOf: pocketsOf(W2_SAVE, "BW2") }).bytes;
}

function changedOutside(before: Uint8Array, after: Uint8Array, ranges: Array<[number, number]>): number[] {
  const out: number[] = [];
  for (let i = 0; i < before.length; i++) if (before[i] !== after[i] && !ranges.some(([a, b]) => i >= a && i < b)) out.push(i);
  return out;
}

describe("save container and document", () => {
  it("opens raw and DeSmuME saves and writes the same container back", () => {
    const sav = openSaveContainer(W2_SAVE, "Black 2.sav");
    expect(sav.kind).toBe("sav");
    expect(buildSaveContainer(sav, sav.raw)).toEqual(W2_SAVE);
    const dsv = openSaveContainer(BW1_DSV, "white.dsv");
    expect(dsv.kind).toBe("dsv");
    expect(dsv.trailer.length).toBe(BW1_DSV.length - 0x80000);
    expect(buildSaveContainer(dsv, dsv.raw)).toEqual(BW1_DSV);
    expect(() => openSaveContainer(new Uint8Array(1000), "x.sav")).toThrow(/512 KiB/u);
    expect(() => openSaveContainer(W2_SAVE, "battle.dst")).toThrow(/savestate/u);
    expect(editedSaveName("POKEMON B2.sav")).toBe("POKEMON B2 (edited).sav");
  });

  it("recovers both families and round-trips every payload unedited", () => {
    const w2 = SaveDocument.open(W2_SAVE);
    expect([w2.family, w2.format, w2.game]).toEqual(["BW2", "retail", "W2"]);
    const out = w2.encode();
    expect(recoverSave(out, w2.layout).payloads.every((payload, i) => payload.every((b, j) => b === w2.originalBlock(i)[j]))).toBe(true);
    expect(out.subarray(0x4c000)).toEqual(W2_SAVE.subarray(0x4c000));
    const bw1 = SaveDocument.open(openSaveContainer(BW1_DSV, "white.dsv").raw);
    expect([bw1.family, bw1.format]).toEqual(["BW1", "retail"]);
    expect(["B", "W"]).toContain(bw1.game);
    expect(bw1.encode().length).toBe(0x80000);
    const expanded = SaveDocument.open(expandedW2());
    expect([expanded.family, expanded.format]).toEqual(["BW2", "expanded"]);
  });

  it("recovers a block from the other bank and refuses a mixed save", () => {
    const damaged = W2_SAVE.slice();
    const layout = saveLayout("BW2", "retail");
    const block = layout.blocks[BLOCKS.trainer];
    damaged[block.offset + 4] ^= 0xff; // copy 0's trainer block no longer matches its CRC
    const doc = SaveDocument.open(damaged);
    expect(doc.recoveredBlocks).toBeGreaterThanOrEqual(1);
    const mixed = W2_SAVE.slice();
    const expanded = expandedW2();
    mixed.set(expanded.subarray(0x26000, 0x4c000), 0x26000);
    expect(() => SaveDocument.open(mixed)).toThrow(/retail and an Item Expansion/u);
  });
});

describe("PK5 records", () => {
  it("re-encrypts every stored and party record to the same bytes", () => {
    const doc = SaveDocument.open(W2_SAVE);
    const party = doc.block(BLOCKS.party);
    for (let i = 0; i < party[4]; i++) {
      const encrypted = party.slice(8 + i * 220, 8 + (i + 1) * 220);
      expect(encryptPk5(decryptPk5(encrypted))).toEqual(encrypted);
    }
    const box = doc.block(BLOCKS.firstBox);
    for (let i = 0; i < 30; i++) {
      const encrypted = box.slice(i * 136, (i + 1) * 136);
      expect(encryptPk5(decryptPk5(encrypted))).toEqual(encrypted);
    }
  });

  it("changes only the bits each accessor owns", () => {
    const storage = new PokemonStorage(SaveDocument.open(W2_SAVE));
    const pk = storage.party()[0]!;
    const before = pk.data.slice();
    // Bytes patches own: counters, Training Items, Following gifts, wide ability bits.
    pk.data[0x43] = 0xd6; pk.data[0x5e] = 7; pk.data[0x66] = 0x21; pk.data[0x67] = 0x80; pk.data[0x86] = 0xd5; pk.data[0x42] |= 0xc0;
    const owned = pk.data.slice();
    pk.species = 25; pk.heldItem = 234; pk.setNickname("Sparky"); pk.nature = 10; pk.hiddenAbility = true; pk.nsPokemon = true;
    pk.setIv("spe", 31); pk.setEv("spa", 252); pk.setMove(0, 85); pk.setPpUps(0, 3); pk.form = 0; pk.gender = 1;
    pk.setPokerus(3, 2); pk.metLevel = 12; pk.otFemale = true; pk.setOtName("Rosa"); pk.setDate(0x7b, "2026-11-30");
    for (const [a, b] of PK5_UNNAMED_RANGES) for (let i = a; i < b; i++) expect(pk.data[i], `byte ${i.toString(16)}`).toBe(owned[i]);
    expect(pk.data[0x42] & 0xc0).toBe(0xc0);
    expect(pk.nickname).toBe("Sparky");
    expect(pk.date(0x7b)).toBe("2026-11-30");
    expect(before.length).toBe(220);
    const round = Pk5.fromEncrypted(pk.encrypt());
    expect(round.data.subarray(8)).toEqual(pk.data.subarray(8));
    expect(round.pid).toBe(pk.pid);
    expect(round.checksumValid).toBe(true);
  });
});

describe("Pokémon storage", () => {
  it("moves a Pokémon from the party to a box, closing the party up and leaving other blocks alone", () => {
    const doc = SaveDocument.open(W2_SAVE);
    const storage = new PokemonStorage(doc);
    const party = storage.party();
    const moving = party[1]!;
    storage.set({ area: "box", box: 5, index: 0 }, moving.resized(136));
    storage.setParty(party.map((pk, i) => (i === 1 ? undefined : pk)));
    expect(storage.partyCount).toBe(5);
    expect(storage.party()[1]!.pid).toBe(party[2]!.pid);
    expect(storage.get({ area: "box", box: 5, index: 0 })!.pid).toBe(moving.pid);
    expect(doc.changedBlocks()).toEqual([BLOCKS.firstBox + 5, BLOCKS.party]);
    const out = SaveDocument.open(doc.encode());
    expect(new PokemonStorage(out).partyCount).toBe(5);
  });

  it("reads and renames boxes", () => {
    const doc = SaveDocument.open(W2_SAVE);
    const storage = new PokemonStorage(doc);
    expect(storage.boxName(0)).toBe("BOX 1");
    storage.setBoxName(0, "Team");
    expect(storage.boxName(0)).toBe("Team");
    expect(doc.changedRanges(BLOCKS.boxMain).every(([a, b]) => a >= 4 && b <= 4 + 0x28)).toBe(true);
  });
});

describe("Bag", () => {
  it("round-trips a retail Bag and keeps Free Space bits of items not in it", () => {
    const doc = SaveDocument.open(W2_SAVE);
    const pocketOf = pocketsOf(W2_SAVE, "BW2");
    const bag = readBag(doc, pocketOf);
    const before = doc.block(BLOCKS.bag).slice();
    writeBag(doc, bag, pocketOf);
    expect(doc.block(BLOCKS.bag)).toEqual(before);
    setFree(bag, 600, true);
    bag.pockets[0][0].count = 42;
    writeBag(doc, bag, pocketOf);
    expect(isFree(readBag(doc, pocketOf), 600)).toBe(true);
    expect(readBag(doc, pocketOf).pockets[0][0].count).toBe(42);
  });

  it("writes an expanded pool grouped by pocket with a custom item", () => {
    const doc = SaveDocument.open(expandedW2());
    const pocketOf = pocketsOf(W2_SAVE, "BW2");
    const bag = readBag(doc, pocketOf);
    expect(bag.kind).toBe("expanded");
    bag.pockets[0].push({ item: 700, count: 5 });
    expect(bagProblems(bag, pocketOf, () => true).filter((p) => p.blocking)).toEqual([]);
    writeBag(doc, bag, pocketOf);
    const again = readBag(doc, pocketOf);
    expect(again.pockets[0].at(-1)).toEqual({ item: 700, count: 5 });
    expect(SaveDocument.open(doc.encode()).format).toBe("expanded");
    bag.pockets[0].push({ item: 700, count: 1 });
    expect(bagProblems(bag, pocketOf, () => true).some((p) => p.blocking)).toBe(true);
  });
});

describe("event work", () => {
  it("sets single flags and works at each family's offsets", () => {
    for (const raw of [W2_SAVE, openSaveContainer(BW1_DSV, "white.dsv").raw]) {
      const doc = SaveDocument.open(raw);
      const work = new EventWork(doc);
      const layout = EVENT_LAYOUTS[doc.family];
      const flag = layout.trainerBase + 7;
      const was = work.flag(flag);
      work.setFlag(flag, !was);
      expect(work.flag(flag)).toBe(!was);
      work.setWork(0x4001, 1234);
      expect(work.work(0x4001)).toBe(1234);
      const ranges = doc.changedRanges(BLOCKS.eventWork);
      expect(ranges.every(([a, b]) => (a >= 2 && b <= 4) || (a >= layout.flagsAt + (flag >> 3) && b <= layout.flagsAt + (flag >> 3) + 1))).toBe(true);
      expect(() => work.setFlag(layout.lastFlag + 1, true)).toThrow();
    }
  });
});

describe("Battle Log", () => {
  function withLog(): SaveDocument {
    const doc = SaveDocument.open(expandedW2());
    BLOCKS.battleLog.forEach((index, n) => {
      const block = doc.block(index);
      block.fill(0, 0, 16 + LOG_CAPACITY[n] * 14);
      put32(block, 0, KLOG); put16(block, 4, 2); put16(block, 8, LOG_CAPACITY[n]);
    });
    return doc;
  }
  const record = (trainer: number): BattleRecord => ({ trainer, partyCount: 2, species: [25, 133, 0, 0, 0, 0], enemyCredits: [1, 2, 7, 0, 0, 0], playerCredits: [1, 0, 0, 0, 0, 0], reserved: 5 });

  it("writes records across blocks in order and reads them back", () => {
    const doc = withLog();
    const tail = doc.block(31).slice(16 + 110 * 14);
    const log = readBattleLog(doc);
    log.records = Array.from({ length: 360 }, (_, i) => record(i % 1000));
    writeBattleLog(doc, log);
    const back = readBattleLog(doc);
    expect(back.records.length).toBe(360);
    expect(back.blocks.map((b) => b.used)).toEqual([350, 10, 0]);
    expect(back.records[355]).toEqual(record(355));
    expect(doc.block(31).slice(16 + 110 * 14)).toEqual(tail);
    back.records.splice(0, 300);
    writeBattleLog(doc, back);
    expect(readBattleLog(doc).blocks.map((b) => b.used)).toEqual([60, 0, 0]);
    expect(doc.block(30).subarray(16, 16 + 14).every((b) => b === 0)).toBe(true);
  });

  it("leaves headerless blocks alone", () => {
    const doc = SaveDocument.open(W2_SAVE);
    const log = readBattleLog(doc);
    expect(log.blocks.every((b) => !b.valid)).toBe(true);
    writeBattleLog(doc, log);
    expect(doc.changedBlocks()).toEqual([]);
  });
});

describe("C-Gear and the Y button", () => {
  it("writes a checksummed Quick Actions record and the Y list", () => {
    const doc = SaveDocument.open(W2_SAVE);
    expect(readQuickActions(doc).kind).toBe("empty");
    writeQuickActions(doc, { kind: "bw2", skin: 3, legacyMarker: false, entries: Array.from({ length: 8 }, (_, i) => ({ button: i + 1, x: i * 4, y: 9 })) });
    const record = readQuickActions(doc);
    expect(record.kind).toBe("bw2");
    expect(record.kind === "bw2" && record.skin).toBe(3);
    writeYButton(doc, [0, 5, 28]);
    expect(readYButton(doc)).toEqual([0, 5, 28]);
    expect(doc.block(BLOCKS.cgear)[0x5c + 3]).toBe(0xff);
  });
});

describe("trainer and Pokédex", () => {
  it("reads the trainer, money and badges, and edits options bits alone", () => {
    const doc = SaveDocument.open(W2_SAVE);
    const trainer = new Trainer(doc);
    expect(trainer.name).toBe("Red");
    expect(trainer.money).toBe(9_999_999);
    expect(trainer.badges).toBe(0xff);
    const config = trainer.config;
    trainer.setConfigBit(11, true);
    expect(trainer.config).toBe(config | 0x800);
    trainer.money = 123;
    expect(new Trainer(SaveDocument.open(doc.encode())).money).toBe(123);
  });

  it("edits retail Pokédex lists without touching the extension area", () => {
    const doc = SaveDocument.open(W2_SAVE);
    const dex = new Pokedex(doc);
    expect(dex.extended).toBe(false);
    dex.setCaught(25, true);
    expect(dex.entry(25).caught).toBe(true);
    expect(dex.entry(25).seen.some(Boolean)).toBe(true);
    expect(doc.changedRanges(BLOCKS.block54).every(([, b]) => b <= 0x328)).toBe(true);
    expect(() => dex.setCaught(700, true)).toThrow();
  });
});

it("encodeSave and SaveDocument agree", () => {
  const doc = SaveDocument.open(W2_SAVE);
  const recovered = recoverSave(W2_SAVE, doc.layout);
  expect(doc.encode()).toEqual(encodeSave(W2_SAVE, doc.layout, recovered.payloads, recovered.counts, recovered.generation));
  expect(changedOutside(W2_SAVE.subarray(0, 0x26000), doc.encode().subarray(0, 0x26000), []).length).toBe(0);
});

it("maps key items to Y button codes per family", () => {
  // Black / White's ITEM_GetRegisterFlagId table holds the first seven of Black 2 / White 2's codes.
  expect(shortcutForItem(450, "BW1")).toBe(0); // Bicycle
  expect(shortcutForItem(442, "BW1")).toBe(1); // Town Map
  expect(shortcutForItem(466, "BW1")).toBe(6); // Gracidea
  expect(shortcutForItem(628, "BW1")).toBeUndefined(); // DNA Splicers are Black 2 / White 2 only
  expect(shortcutForItem(628, "BW2")).toBe(7);
  expect(itemsForShortcut(28, "BW2")).toEqual([621, 626]);
  expect(itemsForShortcut(28, "BW1")).toEqual([]);
});

it("shows repeated Y button codes once and preserves them until the list is edited", () => {
  const doc = SaveDocument.open(expandedW2());
  const { block, at, length, empty } = Y_LAYOUTS.BW2;
  const shortcuts = doc.block(block).subarray(at, at + length);
  shortcuts.fill(0);
  expect(readYButton(doc)).toEqual([0]);
  expect([...shortcuts]).toEqual(Array(length).fill(0));

  shortcuts.set([0, 12, 0, 12, empty, 18]);
  expect(readYButton(doc)).toEqual([0, 12]);
  writeYButton(doc, [...readYButton(doc), 18]);
  expect([...shortcuts]).toEqual([0, 12, 18, ...Array(length - 3).fill(empty)]);
});

describe("ROM-paired save conversion", () => {
  it.each(["BW1", "BW2"] as const)("round-trips %s without changing party, boxes, progress or container", family => {
    const file = family === "BW1" ? openSaveContainer(BW1_DSV, "white.dsv") : openSaveContainer(W2_SAVE, "white2.sav");
    const source = SaveDocument.open(file.raw);
    const pockets = pocketsOf(file.raw, family);
    const rules = { family, pocketOf: (id: number) => pockets(id) ?? 0 };
    const expanded = convertSaveLayout(source, "expanded", rules);
    const back = convertSaveLayout(expanded, "retail", rules);
    expect(readBag(back, rules.pocketOf)).toEqual(readBag(source, rules.pocketOf));
    expect(back.payloads.every((block, i) => i === 25 || i === 31 || block.every((b,j) => b === source.block(i)[j]))).toBe(true);
    const out = openSaveContainer(buildSaveContainer(file, expanded.encode()), file.name);
    expect(out.trailer).toEqual(file.trailer);
    expect(SaveDocument.open(out.raw).format).toBe("expanded");
    expect(source.changedBlocks()).toEqual([]);
  });
  it("rejects a different game family and unrepresentable items without changing the source", () => {
    const doc = SaveDocument.open(expandedW2());
    const rules = { family: "BW2" as const, pocketOf: () => 0 };
    expect(() => convertSaveLayout(doc, "retail", { ...rules, family: "BW1" })).toThrow(/cannot be converted/);
    const bag = doc.block(BLOCKS.bag);
    bag.fill(0, 4);
    put16(bag, 4, 700);
    put16(bag, 6, 1);
    expect(() => convertSaveLayout(doc, "retail", rules)).toThrow(/700/);
    expect(u16(bag, 4)).toBe(700);
    for (let i = 1; i <= 311; i++) { put16(bag, i * 4, i); put16(bag, i * 4 + 2, 1); }
    expect(() => convertSaveLayout(doc, "retail", rules)).toThrow(/full/);
  });
});
