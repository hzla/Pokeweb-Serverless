import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { readU16, readU32, writeU16, writeU32 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { getAutoHmFieldUsageStatus } from "../pokeweb/autoHmFieldUsageModel";
import { applyGeneralPatchSections, parseGeneralPatch } from "../pokeweb/generalPatchModel";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { detectWhite2ExpandedRigAtlasPatchState, patchWhite2ExpandedRigAtlasArm9 } from "../pokeweb/expandedRigAtlasPatch";
import { importArm9Bytes } from "../pokeweb/fileSystemModel";
import { findHiddenItemArenaBlock, GEN5_HEAP_START_OFFSETS, HIDDEN_ITEM_ARENA_SIZE } from "../pokeweb/hiddenItemArena";
import { readDowsingTable } from "../pokeweb/hiddenItemDowsing";
import { availableHiddenItemSlot, hiddenItemReward, loadHiddenItemTable, moveHiddenItem, placeHiddenItem, removeHiddenItem, replaceHiddenItemReward } from "../pokeweb/hiddenItemModel";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { installMoveExpansion } from "../pokeweb/moveExpansionPatch";
import { getOverworldScene } from "../pokeweb/overworldModel";
import { materializeProjectEdits } from "../pokeweb/projectMaterialize";
import { usedEventFlags } from "../pokeweb/overworldShortcutModel";
import { expandPmcHeapAllocation, installPmcBytes } from "../pokeweb/pmcModel";
import { FIVE_BOX_PMC_LOAD_ADDRESS, fiveBoxPmcEnabled } from "../pokeweb/pmcFiveBoxRuntime";
import { ensurePokemonIconPaletteAssignmentCapacity } from "../pokeweb/pokemonSpriteModel";
import { createNarcStore } from "../pokeweb/projectStore";
import { applyTrainerNaturePatchToArm9, detectTrainerNaturePatchState } from "../pokeweb/trainerNaturePatch";
import { renderGridEntity } from "../ui/overworldEditor";
import { makeMatrixProject } from "./fixtures/matrixProject";
import { romFixtureExists } from "./romFixtures";

function archive(files: Uint8Array[]): NARC {
  const narc = new NARC();
  narc.files = files;
  return narc;
}

function fixture(game: "BW" | "BW2") {
  const project = makeMatrixProject(game);
  const map = new Uint8Array(0x18 + 32 * 32 * 8);
  writeU32(map, 8, 0x14);
  writeU16(map, 0x14, 32);
  writeU16(map, 0x16, 32);
  project.narcs.maps!.rawFiles[0] = map;
  const fileId = game === "BW2" ? 1241 : 865;
  const flag = game === "BW2" ? 0xb04 : 900;
  const bytes = new Uint8Array(68);
  writeU32(bytes, 0, 4);
  writeU32(bytes, 4, 30);
  for (let i = 0; i < 2; i += 1) {
    [0x2e, 0x2a, 0x8000, 17 + i, 0x2a, 0x8001, 1, 0x2a, 0x8002, flag + i, 0x1c, 2811, 0x30, 0x2f, 0x02]
      .forEach((word, n) => writeU16(bytes, 8 + 30 * i + n * 2, word));
  }
  const scripts = Array.from({ length: fileId + 1 }, () => new Uint8Array());
  scripts[fileId] = bytes;
  project.narcs.scripts = createNarcStore("scripts", "scripts", 3, archive(scripts));
  const events = new Uint8Array(28);
  events[4] = 1;
  writeU32(events, 0, 24);
  writeU16(events, 8, 8000);
  writeU16(events, 10, 2);
  writeU16(events, 16, 5);
  writeU16(events, 20, 6);
  project.narcs.overworlds = createNarcStore("overworlds", "overworlds", 4, archive([events]));
  const dowsing = Uint8Array.of(0, 0, 1, 1, 0, 0, 5, 0, 6, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0);
  const table = { overlayId: game === "BW2" ? 12 : 10, offset: 0, flagBase: flag, bytes: dowsing };
  return { project, fileId, table, flag };
}

describe("hidden item shortcuts", () => {
  it.each(["BW", "BW2"] as const)("edits the %s reward in place without changing its flag, placement, or neighboring reward", (game) => {
    const { project, fileId, flag } = fixture(game);
    const scripts = project.narcs.scripts!;
    const expected = scripts.rawFiles[fileId].slice();
    expect(hiddenItemReward(project, 8000)).toEqual({ scriptId: 8000, itemId: 17, quantity: 1, flag });
    expect(replaceHiddenItemReward(project, 0, 0, 17, 1)).toBe(false);
    expect(replaceHiddenItemReward(project, 0, 0, 23, 4)).toBe(true);
    writeU16(expected, 8 + 6, 23);
    writeU16(expected, 8 + 12, 4);
    expect(scripts.rawFiles[fileId]).toEqual(expected);
    expect(scripts.dirty.has(fileId)).toBe(true);
    expect(project.narcs.overworlds!.dirty.size).toBe(0);
    expect(hiddenItemReward(project, 8001)?.itemId).toBe(18);
  });

  it.each(["BW", "BW2"] as const)("reuses a free %s slot and keeps the Dowsing position in sync", (game) => {
    const { project, table, flag } = fixture(game);
    let scene = getOverworldScene(project, 0);
    expect(availableHiddenItemSlot(project)?.scriptId).toBe(8001);
    expect(() => placeHiddenItem(project, table, scene, { x: 5, y: 6, height: 0, itemId: 54, quantity: 2 })).toThrow(/without another interaction/u);
    expect(project.narcs.scripts!.dirty.size).toBe(0);
    expect(project.narcs.overworlds!.dirty.size).toBe(0);
    const index = placeHiddenItem(project, table, scene, { x: 7, y: 8, height: 8, itemId: 54, quantity: 2 });
    scene = getOverworldScene(project, 0);
    const entity = scene.furniture.find((item) => item.index === index)!;
    expect(entity).toMatchObject({ script: 8001, condition: 2, x: 7, y: 8, altitude: 8 });
    expect(hiddenItemReward(project, 8001)).toMatchObject({ itemId: 54, quantity: 2, flag: flag + 1 });
    expect(project.patches?.dirtyOverlayIds).toEqual([table.overlayId]);
    expect(project.overlays[table.overlayId]?.slice(10, 20)).toEqual(Uint8Array.of(1, 0, 1, 0, 0, 0, 7, 0, 8, 0));
    expect(availableHiddenItemSlot(project)).toBeUndefined();

    moveHiddenItem(project, table, scene, entity, 9, 10);
    materializeProjectEdits(project);
    project.narcs.overworlds!.records.clear();
    scene = getOverworldScene(project, 0);
    const moved = scene.furniture.find((item) => item.index === index)!;
    expect(moved).toMatchObject({ x: 9, y: 10, altitude: 8 });
    expect(project.overlays[table.overlayId]?.slice(16, 20)).toEqual(Uint8Array.of(9, 0, 10, 0));
    removeHiddenItem(project, table, scene, moved);
    expect(project.overlays[table.overlayId]?.[12]).toBe(0);
    expect(availableHiddenItemSlot(project)?.scriptId).toBe(8001);
  });

  it("renders a hidden pickup as a distinct, keyboard-accessible marker", () => {
    const { project } = fixture("BW2");
    const [entity] = getOverworldScene(project, 0).furniture;
    const marker = renderGridEntity(entity, () => ({ x: 0, y: 0, tileSize: 32 }), false, "Potion ×3");
    expect(marker).toContain("overworld-hidden-item");
    expect(marker).toContain('data-kind="furniture" data-index="0"');
    expect(marker).toContain('role="button" tabindex="0" aria-label="Hidden item · Potion ×3"');
  });

  it("does not reuse an unplaced pickup that a script still calls", () => {
    const { project } = fixture("BW2");
    expect(availableHiddenItemSlot(project)?.scriptId).toBe(8001);
    project.narcs.scripts!.rawFiles[3] = Uint8Array.of(0x1c, 0, 0x41, 0x1f); // Call global script 8001.
    expect(availableHiddenItemSlot(project)).toBeUndefined();
  });

  for (const [file, count] of [["cleanblack.nds", 177], ["cleanwhite.nds", 177], ["cleanblack2.nds", 213], ["cleanwhite2.nds", 213]] as const) {
    const path = new URL(`../../../${file}`, import.meta.url);
    it.skipIf(!romFixtureExists(path))(`verifies native flags and round-trips a reused pickup in ${file}`, async () => {
      const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, file, { selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix"] });
      const project = await load(readFileSync(path));
      const table = await loadHiddenItemTable(project);
      for (let i = 0; i < count; i += 1) {
        const reward = hiddenItemReward(project, 8000 + i);
        expect(reward?.flag).toBe(readU16(table.bytes, table.offset + i * 10) + table.flagBase);
      }
      expect(availableHiddenItemSlot(project)).toBeUndefined();
      let scene = getOverworldScene(project, 6, 7);
      const first = scene.furniture.find((entity) => entity.script === 8000)!;
      expect(first).toBeDefined();
      removeHiddenItem(project, table, scene, first);
      scene = getOverworldScene(project, 6, 7);
      expect(availableHiddenItemSlot(project)?.scriptId).toBe(8000);
      placeHiddenItem(project, table, scene, { x: first.x, y: first.y, height: first.altitude, itemId: 17, quantity: 2 });
      const reopened = await load(await exportModifiedRom(project, { forDsi: false }));
      expect(getOverworldScene(reopened, 6, 7).furniture.find((entity) => entity.script === 8000)).toMatchObject({ x: first.x, y: first.y, condition: 2 });
      expect(hiddenItemReward(reopened, 8000)).toMatchObject({ itemId: 17, quantity: 2 });
      const reopenedTable = await loadHiddenItemTable(reopened);
      expect(readU16(reopenedTable.bytes, reopenedTable.offset + 6)).toBe(first.x + scene.translateX);
      expect(readU16(reopenedTable.bytes, reopenedTable.offset + 8)).toBe(first.y + scene.translateY);
    }, 30_000);

    it.skipIf(!romFixtureExists(path))(`expands ${file} to 255 pickups and preserves all stock rows on export`, async () => {
      const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, file, { selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix"] });
      const project = await load(readFileSync(path));
      const table = await loadHiddenItemTable(project);
      const originalStock = table.bytes.slice(table.offset, table.offset + count * 10);
      const originalRewards = Array.from({ length: count }, (_, i) => hiddenItemReward(project, 8000 + i));
      let scene = getOverworldScene(project, 6, 7);
      const occupied = new Set(scene.furniture.map((entity) => `${entity.x},${entity.y}`));
      const map = scene.maps[0];
      const tiles = Array.from({ length: map.width * map.height }, (_, i) => ({ x: map.x + i % map.width, y: map.y + Math.floor(i / map.width) }))
        .filter(({ x, y }) => !occupied.has(`${x},${y}`));
      for (let i = 0; i < 255 - count; i += 1) {
        const { x, y } = tiles[i];
        placeHiddenItem(project, table, scene, { x, y, height: 0, itemId: 17, quantity: i + 1 });
        scene = getOverworldScene(project, 6, 7);
      }
      const next = tiles[255 - count];
      expect(() => placeHiddenItem(project, table, scene, { ...next, height: 0, itemId: 17, quantity: 1 })).toThrow(/reached its limit/u);
      const reopened = await load(await exportModifiedRom(project, { forDsi: false }));
      const expandedTable = await loadHiddenItemTable(reopened);
      const state = readDowsingTable(reopened, expandedTable);
      expect(state.count).toBe(255);
      expect(state.bytes.slice(state.offset, state.offset + originalStock.length)).toEqual(originalStock);
      expect(Array.from({ length: count }, (_, i) => hiddenItemReward(reopened, 8000 + i))).toEqual(originalRewards);
      const newFlags = new Set<number>();
      const overworld = getOverworldScene(reopened, 6, 7);
      const reservedFlags = usedEventFlags(reopened);
      for (let i = count; i < 255; i += 1) {
        const reward = hiddenItemReward(reopened, 8000 + i)!;
        const at = state.offset + i * 10;
        const { x, y } = tiles[i - count];
        expect(reward).toMatchObject({ itemId: 17, quantity: i - count + 1 });
        expect(newFlags.has(reward.flag)).toBe(false);
        expect(reservedFlags.has(reward.flag)).toBe(true);
        newFlags.add(reward.flag);
        expect((readU16(state.bytes, at) + table.flagBase) & 0xffff).toBe(reward.flag);
        expect(state.bytes[at + 2]).toBe(1);
        expect(readU16(state.bytes, at + 6)).toBe(x + overworld.translateX);
        expect(readU16(state.bytes, at + 8)).toBe(y + overworld.translateY);
        expect(overworld.furniture.find((entity) => entity.script === 8000 + i)).toMatchObject({ x, y, condition: 2 });
      }
      const last = overworld.furniture.find((entity) => entity.script === 8254)!;
      replaceHiddenItemReward(reopened, 6, last.index, 18, 1);
      moveHiddenItem(reopened, expandedTable, overworld, last, next.x, next.y);
      const moved = readDowsingTable(reopened, expandedTable);
      expect(readU16(moved.bytes, moved.offset + 2540 + 6)).toBe(next.x + overworld.translateX);
      expect(hiddenItemReward(reopened, 8254)).toMatchObject({ itemId: 18, quantity: 1 });
    }, 60_000);
  }

  for (const [file, count] of [["cleanblack.nds", 177], ["cleanwhite.nds", 177], ["cleanblack2.nds", 213], ["cleanwhite2.nds", 213]] as const) {
    const path = new URL(`../../../${file}`, import.meta.url);
    it.skipIf(!romFixtureExists(path))(`preserves ${file} Dowsing with PMC installed in either order`, async () => {
      const bundleName = file === "cleanblack2.nds" ? "PMC_B2_220.rpm" : "PMC_W2_220.rpm";
      const bundle = readFileSync(new URL(`../assets/codeinjection/${bundleName}`, import.meta.url));
      const source = readFileSync(path);
      const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, file, { selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix"] });
      for (const pmcFirst of [true, false]) {
        const project = await load(source);
        if (pmcFirst) installPmcBytes(project, bundle, source);
        const table = await loadHiddenItemTable(project);
        const scene = getOverworldScene(project, 6, 7);
        const map = scene.maps[0];
        placeHiddenItem(project, table, scene, { x: map.x, y: map.y, height: 0, itemId: 17, quantity: 1 });
        if (!pmcFirst) installPmcBytes(project, bundle, source);
        const exported = await exportModifiedRom(project, { forDsi: false });
        const reopened = await load(exported);
        installPmcBytes(reopened, bundle, exported);
        const expanded = await loadHiddenItemTable(reopened);
        expect(readDowsingTable(reopened, expanded).count).toBe(count + 1);
        expect(hiddenItemReward(reopened, 8000 + count)?.itemId).toBe(17);
      }
    }, 30_000);
  }

  for (const [version, file, count] of [["b", "cleanblack.nds", 177], ["w", "cleanwhite.nds", 177], ["b2", "cleanblack2.nds", 213], ["w2", "cleanwhite2.nds", 213]] as const) {
    const path = new URL(`../../../${file}`, import.meta.url);
    it.skipIf(!romFixtureExists(path))(`composes ${file} hidden pickups and Fairy Type Support in either order`, async () => {
      const source = readFileSync(path);
      const fairy = parseGeneralPatch(readFileSync(new URL(`../assets/patches/fairy-${version}.bin`, import.meta.url)));
      const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, file, { selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix"] });
      for (const fairyFirst of [true, false]) {
        const project = await load(source);
        if (fairyFirst) await applyGeneralPatchSections(project, fairy);
        const table = await loadHiddenItemTable(project);
        const scene = getOverworldScene(project, 6, 7);
        const map = scene.maps[0];
        placeHiddenItem(project, table, scene, { x: map.x, y: map.y, height: 0, itemId: 17, quantity: 1 });
        if (!fairyFirst) await applyGeneralPatchSections(project, fairy);
        const reopened = await load(await exportModifiedRom(project, { forDsi: false }));
        expect(readDowsingTable(reopened, await loadHiddenItemTable(reopened)).count).toBe(count + 1);
        expect(hiddenItemReward(reopened, 8000 + count)?.itemId).toBe(17);
      }
    }, 30_000);
  }

  for (const [file, count] of [["cleanblack.nds", 177], ["cleanblack2.nds", 213]] as const) {
    const path = new URL(`../../../${file}`, import.meta.url);
    it.skipIf(!romFixtureExists(path))(`composes ${file} hidden pickups and Move Expansion in either order`, async () => {
      const source = readFileSync(path);
      const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, file, { selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix", "moves", "move_animations"] });
      for (const movesFirst of [true, false]) {
        const project = await load(source);
        if (movesFirst) await installMoveExpansion(project);
        const table = await loadHiddenItemTable(project);
        const scene = getOverworldScene(project, 6, 7);
        const map = scene.maps[0];
        placeHiddenItem(project, table, scene, { x: map.x, y: map.y, height: 0, itemId: 17, quantity: 1 });
        if (!movesFirst) await installMoveExpansion(project);
        const reopened = await load(await exportModifiedRom(project, { forDsi: false }));
        expect(reopened.narcs.moves!.fileCount).toBeGreaterThan(560);
        expect(readDowsingTable(reopened, await loadHiddenItemTable(reopened)).count).toBe(count + 1);
        expect(hiddenItemReward(reopened, 8000 + count)?.itemId).toBe(17);
      }
    }, 30_000);
  }

  const white2 = new URL("../../../cleanwhite2.nds", import.meta.url);
  it.skipIf(!romFixtureExists(white2))("preserves the original White 2 PMC reservation for legacy installs and upgrades", async () => {
    const source = readFileSync(white2);
    const legacy = readFileSync(new URL("../assets/codeinjection/PMC_W2_200.rpm", import.meta.url));
    const compact = readFileSync(new URL("../assets/codeinjection/PMC_W2_220.rpm", import.meta.url));
    const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, "cleanwhite2.nds", { selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix"] });
    for (const pmcFirst of [false, true]) {
      const project = await load(source);
      if (pmcFirst) expect(installPmcBytes(project, legacy, source).overlayBaseAddress).toBe(FIVE_BOX_PMC_LOAD_ADDRESS);
      const table = await loadHiddenItemTable(project);
      const scene = getOverworldScene(project, 6, 7);
      const map = scene.maps[0];
      placeHiddenItem(project, table, scene, { x: map.x, y: map.y, height: 0, itemId: 17, quantity: 1 });
      if (!pmcFirst) expect(installPmcBytes(project, legacy, source).overlayBaseAddress).toBe(FIVE_BOX_PMC_LOAD_ADDRESS);
      const exported = await exportModifiedRom(project, { forDsi: false });
      const upgraded = await load(exported);
      const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
        if (String(url).endsWith("/PMC_W2_200.rpm")) return new Response(new Uint8Array(legacy));
        if (String(url).endsWith("/PMC_W2_220.rpm")) return new Response(new Uint8Array(compact));
        throw new Error(`Unexpected PMC bundle: ${url}`);
      });
      try {
        expect((await expandPmcHeapAllocation(upgraded)).overlayBaseAddress).toBe(FIVE_BOX_PMC_LOAD_ADDRESS);
      } finally {
        fetch.mockRestore();
      }
      const reopened = await load(await exportModifiedRom(upgraded, { forDsi: false }));
      expect(readDowsingTable(reopened, await loadHiddenItemTable(reopened)).count).toBe(214);
      expect(hiddenItemReward(reopened, 8213)?.itemId).toBe(17);
    }
  }, 30_000);
  it.skipIf(!romFixtureExists(white2))("preserves White 2's fixed Five-Box load address in either install order", async () => {
    const source = readFileSync(white2);
    const bundle = readFileSync(new URL("../assets/codeinjection/PMC_W2_220.rpm", import.meta.url));
    const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, "cleanwhite2.nds", { selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix"] });
    for (const fiveBoxFirst of [true, false]) {
      const project = await load(source);
      if (fiveBoxFirst) expect(installPmcBytes(project, bundle, source, true).overlayBaseAddress).toBe(FIVE_BOX_PMC_LOAD_ADDRESS);
      const table = await loadHiddenItemTable(project);
      const scene = getOverworldScene(project, 6, 7);
      const map = scene.maps[0];
      placeHiddenItem(project, table, scene, { x: map.x, y: map.y, height: 0, itemId: 17, quantity: 1 });
      if (!fiveBoxFirst) expect(installPmcBytes(project, bundle, source, true).overlayBaseAddress).toBe(FIVE_BOX_PMC_LOAD_ADDRESS);
      const reopened = await load(await exportModifiedRom(project, { forDsi: false }));
      expect(fiveBoxPmcEnabled(reopened)).toBe(true);
      expect(readDowsingTable(reopened, await loadHiddenItemTable(reopened)).count).toBe(214);
    }
  }, 30_000);
  it.skipIf(!romFixtureExists(white2))("moves a table from the earlier allocator out of White 2's Five-Box window", async () => {
    const source = readFileSync(white2);
    const bundle = readFileSync(new URL("../assets/codeinjection/PMC_W2_220.rpm", import.meta.url));
    const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, "cleanwhite2.nds", { selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix"] });
    for (const pmcFirst of [false, true]) {
      const project = await load(source);
      if (pmcFirst) installPmcBytes(project, bundle, source);
      const table = await loadHiddenItemTable(project);
      table.sites!.placementFloor = 0;
      const scene = getOverworldScene(project, 6, 7);
      const map = scene.maps[0];
      placeHiddenItem(project, table, scene, { x: map.x, y: map.y, height: 0, itemId: 17, quantity: 1 });
      const previousOffset = findHiddenItemArenaBlock(project.arm9)!;
      const earlier = await exportModifiedRom(project, { forDsi: false });
      const upgraded = await load(earlier);
      expect(installPmcBytes(upgraded, bundle, earlier, true).overlayBaseAddress).toBe(FIVE_BOX_PMC_LOAD_ADDRESS);
      expect(findHiddenItemArenaBlock(upgraded.arm9)).toBeGreaterThan(previousOffset);
      const reopened = await load(await exportModifiedRom(upgraded, { forDsi: false }));
      expect(fiveBoxPmcEnabled(reopened)).toBe(true);
      expect(readDowsingTable(reopened, await loadHiddenItemTable(reopened)).count).toBe(214);
      expect(hiddenItemReward(reopened, 8213)?.itemId).toBe(17);
    }
  }, 30_000);
  it.skipIf(!romFixtureExists(white2))("preserves native helpers and the icon palette on either side of hidden item expansion", async () => {
    const source = readFileSync(white2);
    const bundle = readFileSync(new URL("../assets/codeinjection/PMC_W2_220.rpm", import.meta.url));
    const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, "cleanwhite2.nds", { selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix"] });
    const hooks = (project: Awaited<ReturnType<typeof load>>) => {
      const nature = applyTrainerNaturePatchToArm9(project.arm9, "W2")!;
      const rig = patchWhite2ExpandedRigAtlasArm9(nature.arm9);
      project.arm9 = rig.arm9;
      project.arm9Dirty = true;
      ensurePokemonIconPaletteAssignmentCapacity(project, 1024);
      return { nature: nature.hookAddress, rig: rig.patchedAddresses[1] };
    };
    for (const hooksFirst of [true, false]) {
      const project = await load(source);
      installPmcBytes(project, bundle, source);
      const early = hooksFirst ? hooks(project) : undefined;
      const table = await loadHiddenItemTable(project);
      const scene = getOverworldScene(project, 6, 7);
      const map = scene.maps[0];
      placeHiddenItem(project, table, scene, { x: map.x, y: map.y, height: 0, itemId: 17, quantity: 1 });
      const installed = early ?? hooks(project);
      const ram = 0x02004000;
      const hidden = ram + findHiddenItemArenaBlock(project.arm9)!;
      for (const helper of [installed.nature, installed.rig]) {
        if (hooksFirst) expect(helper).toBeLessThan(hidden);
        else expect(helper).toBeGreaterThanOrEqual(hidden + HIDDEN_ITEM_ARENA_SIZE);
        expect(helper).toBeLessThan(readU32(project.arm9, GEN5_HEAP_START_OFFSETS.W2));
      }
      const exported = await exportModifiedRom(project, { forDsi: false });
      const reopened = await load(exported);
      installPmcBytes(reopened, bundle, exported);
      expect(detectTrainerNaturePatchState(reopened.arm9, "W2")).toBe("patched");
      expect(detectWhite2ExpandedRigAtlasPatchState(reopened.arm9)).toBe("patched");
      expect(readDowsingTable(reopened, await loadHiddenItemTable(reopened)).count).toBe(214);
    }
  }, 30_000);

  it.skipIf(!romFixtureExists(white2))("refuses overlapping overlays and a restored field overlay or ARM9 on export/import", async () => {
    const source = readFileSync(white2);
    const project = await loadProjectFromRomBytes(source, "cleanwhite2.nds", { selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix"] });
    const stockArm9 = project.arm9;
    const rom = new NintendoDSRom(source, { fileData: "view" });
    const table = await loadHiddenItemTable(project);
    const scene = getOverworldScene(project, 6, 7);
    const map = scene.maps[0];
    placeHiddenItem(project, table, scene, { x: map.x, y: map.y, height: 0, itemId: 17, quantity: 1 });
    expect(getAutoHmFieldUsageStatus(project).compatible).toBe(true);
    const workingArm9 = project.arm9;
    expect(() => importArm9Bytes(project, rom, stockArm9)).toThrow(/missing the expanded hidden item table/u);
    expect(project.arm9).toBe(workingArm9);
    const overlap = rom.arm9OverlayTable.slice();
    writeU32(overlap, 4, rom.arm9RamAddress + findHiddenItemArenaBlock(project.arm9)!);
    project.patches!.arm9OverlayTable = overlap;
    await expect(exportModifiedRom(project, { forDsi: false })).rejects.toThrow(/Overlay 0 overlaps the expanded hidden item table/u);
    const nature = applyTrainerNaturePatchToArm9(project.arm9, "W2")!;
    project.arm9 = nature.arm9;
    writeU32(overlap, 4, nature.hookAddress & ~1);
    await expect(exportModifiedRom(project, { forDsi: false })).rejects.toThrow(/Overlay 0 overlaps a native helper/u);
    delete project.patches!.arm9OverlayTable;
    project.overlays[table.overlayId] = table.bytes;
    await expect(exportModifiedRom(project, { forDsi: false })).rejects.toThrow(/field overlay no longer points/u);
  }, 30_000);
});
