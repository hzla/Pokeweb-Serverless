import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { readU16, readU32, writeU32 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { auditBw2TrainerClasses, BW2_CLASS_LIMIT } from "../pokeweb/bw2TrainerClassAudit";
import { patchWhite2ExpandedRigAtlasArm9 } from "../pokeweb/expandedRigAtlasPatch";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { validateHiddenItemExport } from "../pokeweb/hiddenItemDowsing";
import { loadHiddenItemTable, placeHiddenItem } from "../pokeweb/hiddenItemModel";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { nativeArm9Helpers } from "../pokeweb/nativeArm9HelperArena";
import { getOverworldScene } from "../pokeweb/overworldModel";
import { getPmcOverlayReservation, installPmcBytes } from "../pokeweb/pmcModel";
import { ensurePokemonIconPaletteAssignmentCapacity } from "../pokeweb/pokemonSpriteModel";
import type { ProjectState } from "../pokeweb/projectStore";
import { writeRpm } from "../pokeweb/rpm";
import { applyTrainerNaturePatchToArm9 } from "../pokeweb/trainerNaturePatch";
import { romFixtureExists } from "./romFixtures";

const ram = 0x02004000;

// Stand in for a future class block. No trainer classes, code or pointers are edited.
function occupy(project: ProjectState, plan: ReturnType<typeof auditBw2TrainerClasses>) {
  const marker = plan.start - ram;
  const arm9 = new Uint8Array(plan.end - ram);
  arm9.set(project.arm9);
  arm9.set(new TextEncoder().encode("PWA9HLP1"), marker);
  writeU32(arm9, marker + 8, plan.end - plan.start - 16);
  writeU32(arm9, marker + 12, plan.end - plan.start);
  arm9.fill(0xaa, marker + 16);
  writeU32(arm9, plan.heapPointer - ram, plan.end);
  project.arm9 = arm9;
  project.arm9Dirty = true;
}

for (const version of ["B2", "W2"] as const) {
  const fixture = new URL(`../../../clean${version === "B2" ? "black" : "white"}2.nds`, import.meta.url);
  const test = it.runIf(romFixtureExists(fixture));
  const load = (bytes: Uint8Array) => loadProjectFromRomBytes(bytes, "test.nds", {
    selectedNarcs: ["headers", "overworlds", "scripts", "maps", "matrix", "message_texts"],
  });

  test(`${version} verifies the three literal consumers and rejects collisions without writing`, async () => {
    const bytes = readFileSync(fixture);
    const rom = new NintendoDSRom(bytes, { fileData: "view" });
    const project = await load(bytes);
    const before = project.arm9.slice();
    const plan = auditBw2TrainerClasses(project, rom);
    expect(project.arm9.every((byte, i) => byte === before[i])).toBe(true);
    expect(project.texts.banks.tr_classes).toHaveLength(236);
    expect(BW2_CLASS_LIMIT - 236).toBe(19);
    expect(readU16(before, plan.spriteLimit - ram)).toBe(0x28ec);
    expect(plan.end - plan.table).toBe(1024);
    expect(plan.start).toBe(plan.overlayEnd + 0x8000);
    // The fourth in-range ARM9 word at 0xbe18 is two Thumb instructions.
    const refs = (data: Uint8Array) => {
      const offsets: number[] = [];
      for (let i = 0; i + 4 <= data.length; i += 4) {
        const relative = readU32(data, i) - plan.originalTable;
        if (relative >= 0 && relative < 236 * 4) offsets.push(i);
      }
      return offsets;
    };
    expect(refs(before)).toEqual([0xbe18, plan.genderPointer - ram, plan.spritePointer - ram, plan.approachPointer - ram]);
    for (const overlay of rom.loadArm9Overlays().values()) expect(refs(overlay.data)).toEqual([]);
    for (const site of [plan.genderPointer, plan.spritePointer, plan.approachPointer, plan.spriteLimit, plan.heapPointer - 4]) {
      project.arm9[site - ram] ^= 1;
      expect(() => auditBw2TrainerClasses(project, rom)).toThrow();
      project.arm9[site - ram] ^= 1;
    }
    writeU32(project.arm9, 0x100, plan.originalTable);
    expect(() => auditBw2TrainerClasses(project, rom)).toThrow(/Unexpected trainer class reference/);
    project.arm9.set(before.subarray(0x100, 0x104), 0x100);
    const overlap = rom.arm9OverlayTable.slice();
    writeU32(overlap, 4, plan.start - 32);
    writeU32(overlap, 8, 32);
    writeU32(overlap, 12, 4);
    expect(() => auditBw2TrainerClasses(project, rom, overlap)).toThrow(/overlay/);
    for (const address of [plan.genderPointer, plan.table, plan.heapPointer, plan.end - 2]) {
      const dll = writeRpm({
        code: new Uint8Array(4), baseAddress: 0, bssSize: 0, metadata: {},
        symbols: [{ type: "VALUE", name: "test", address: 0, attributes: 0, size: 4 }],
        relocations: [{ target: { module: "ARM9", address, type: "FULL_COPY" }, sourceSymbolIndex: 0 }],
      }, { ident: "DLXF" });
      project.fileSystem = { replacements: {}, additions: { "patches/Conflict.dll": dll } };
      expect(() => auditBw2TrainerClasses(project, rom)).toThrow(/Conflict.dll/);
    }
    project.fileSystem = undefined;
    occupy(project, plan);
    expect(() => validateHiddenItemExport(project, rom, {
      nativeOverlayTable: rom.arm9OverlayTable, finalOverlayTable: overlap, fileBytes: id => rom.files[id],
    })).toThrow(/overlaps a native helper/);
  }, 30000);

  test(`${version} protects the planned space on both sides of PMC, hidden items and native helpers`, async () => {
    const source = readFileSync(fixture);
    const rom = new NintendoDSRom(source, { fileData: "view" });
    const bundle = readFileSync(new URL(`../assets/codeinjection/PMC_${version}_220.rpm`, import.meta.url));
    for (const first of [true, false]) {
      const project = await load(source);
      const original = auditBw2TrainerClasses(project, rom);
      if (first) occupy(project, original);
      const loader = installPmcBytes(project, bundle, source, version === "W2");
      if (version === "W2") expect(loader.overlayBaseAddress).toBe(0x021fd0c0);
      const hooks = () => {
        project.arm9 = applyTrainerNaturePatchToArm9(project.arm9, version)!.arm9;
        if (version === "W2") project.arm9 = patchWhite2ExpandedRigAtlasArm9(project.arm9).arm9;
        project.arm9Dirty = true;
        ensurePokemonIconPaletteAssignmentCapacity(project, 1024);
      };
      if (first) hooks();
      const table = await loadHiddenItemTable(project);
      const scene = getOverworldScene(project, 6, 7);
      const { x, y } = scene.maps[0];
      placeHiddenItem(project, table, scene, { x, y, height: 0, itemId: 17, quantity: 1 });
      if (!first) hooks();
      const plan = first ? original : auditBw2TrainerClasses(project, rom);
      if (!first) {
        expect(plan.start).toBeGreaterThanOrEqual(ram + project.arm9.length);
        occupy(project, plan);
      }
      if (first && version === "W2") {
        const { overlayPath, version: loaderVersion } = project.codeInjection!.pmc!;
        const altered = project.fileSystem!.additions![overlayPath].slice();
        // Five-Box may retain the original aligned end but never a position inside the reservation.
        expect(readU32(altered, 0x3c)).toBe(plan.end);
        writeU32(altered, 0x3c, plan.end - 32);
        expect(() => getPmcOverlayReservation(rom, altered, loader.overlayBaseAddress, loaderVersion, project.arm9))
          .toThrow(/startup reservation/);
        writeU32(altered, 0x3c, plan.end);
      }
      const exported = await exportModifiedRom(project, { forDsi: false });
      const reopened = await load(exported);
      expect([...nativeArm9Helpers(reopened.arm9)]).toContainEqual({ start: plan.start - ram, end: plan.end - ram });
      expect(reopened.arm9.subarray(plan.start - ram + 16, plan.end - ram).every(byte => byte === 0xaa)).toBe(true);
      expect(readU32(reopened.arm9, plan.heapPointer - ram)).toBeGreaterThanOrEqual(ram + reopened.arm9.length);
      expect(installPmcBytes(reopened, bundle, exported, version === "W2").overlayBaseAddress).toBe(loader.overlayBaseAddress);
    }
  }, 60000);
}
