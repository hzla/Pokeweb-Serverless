import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { readU16 } from "../nds/binary";
import { NintendoDSRom } from "../nds/rom";
import { getFacilityRegulationRecord, updateFacilityRegulationField } from "../pokeweb/battleFacilityModel";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import {
  DRIFTVEIL_OVERLAY, PWT_BATTLE_OVERLAY, firstVisitPlayerScaling, loadDriftveilLevelOverlay, materializeDriftveilLevels, readsDriftveilRegulation, requestDriftveilRegulationLevel,
} from "../pokeweb/pwtDriftveilLevels";
import { pwtTournament, setFirstVisitPlayerScaling } from "../pokeweb/pwtModel";
import { renderTournamentLevel } from "../ui/pwtEditor";
import { getPwtSixPokemonStatus, installPwtSixPokemon } from "../pokeweb/pwtSixPokemonRuntime";
import { romFixtureExists } from "./romFixtures";

describe("automatic Driftveil regulation levels", () => {
  for (const name of ["black", "white"]) {
    const fixture = new URL(`../../../clean${name}2.nds`, import.meta.url);
    it.runIf(romFixtureExists(fixture))(`matches player levels only on the first visit and reverses the edit on ${name} 2`, async () => {
      const load = async (data: Uint8Array) => {
        const rom = new NintendoDSRom(data, { fileData: "view" });
        const project = await loadProjectFromRomBytes(data, "test.nds", { selectedNarcs: ["regulations"] });
        project.originalRomBytes = data;
        loadDriftveilLevelOverlay(project, rom);
        return { project, rom };
      };
      const { project, rom } = await load(new Uint8Array(readFileSync(fixture)));
      const original = project.overlays[PWT_BATTLE_OVERLAY]!.slice();
      const story = pwtTournament(11)!;
      expect(firstVisitPlayerScaling(project)).toBe(false);
      expect(renderTournamentLevel(project, story)).toContain("Match player levels to Lv. 25");
      expect(renderTournamentLevel(project, pwtTournament(4)!)).not.toContain("data-pwt-scale-player");
      updateFacilityRegulationField(project, 37, "levelRange", 2);
      setFirstVisitPlayerScaling(project, true);
      setFirstVisitPlayerScaling(project, false);
      expect(getFacilityRegulationRecord(project, 37).levelRange).toBe(2);
      setFirstVisitPlayerScaling(project, true);
      expect(getFacilityRegulationRecord(project, 37).levelRange).toBe(4);
      expect(renderTournamentLevel(project, story)).toContain("data-pwt-scale-player checked");
      project.overlays[PWT_BATTLE_OVERLAY]![0x186c] ^= 1;
      expect(firstVisitPlayerScaling(project)).toBeUndefined();
      expect(() => materializeDriftveilLevels(project, rom)).toThrow(/overlay 134/);
      project.overlays[PWT_BATTLE_OVERLAY] = original.slice();
      materializeDriftveilLevels(project, rom);
      const battle = project.overlays[PWT_BATTLE_OVERLAY]!;
      expect([...battle.keys()].filter(i => battle[i] !== original[i])).toEqual([0x186e, 0x186f]);
      expect(readU16(battle, 0x186e)).toBe(0x46c0);
      expect(readsDriftveilRegulation(project, "firstVisit")).toBe(false);

      updateFacilityRegulationField(project, 37, "level", 36);
      expect(renderTournamentLevel(project, story)).toContain("Match player levels to Lv. 36");
      const imported = await load(await exportModifiedRom(project));
      expect(firstVisitPlayerScaling(imported.project)).toBe(true);
      expect(readsDriftveilRegulation(imported.project, "firstVisit")).toBe(true);
      expect(readsDriftveilRegulation(imported.project, "repeatable")).toBe(false);
      expect(getFacilityRegulationRecord(imported.project, 37)).toMatchObject({ level: 36, levelRange: 4 });
      updateFacilityRegulationField(imported.project, 37, "levelRange", 1);
      expect(() => materializeDriftveilLevels(imported.project, imported.rom)).toThrow(/Match player levels/);
      setFirstVisitPlayerScaling(imported.project, false);
      materializeDriftveilLevels(imported.project, imported.rom);
      expect(imported.project.overlays[PWT_BATTLE_OVERLAY]).toEqual(original);
      expect(getFacilityRegulationRecord(imported.project, 37)).toMatchObject({ level: 36, levelRange: 3 });
    }, 90000);

    it.runIf(romFixtureExists(fixture))(`exports repeatable Driftveil independently without code injection on ${name} 2`, async () => {
      const bytes = new Uint8Array(readFileSync(fixture));
      const project = await loadProjectFromRomBytes(bytes, "test.nds", { selectedNarcs: ["regulations"] });
      project.originalRomBytes = bytes;
      // Explicitly choosing the existing regulation level of 50 on the
      // tournament page must still remove repeatable Driftveil's override.
      requestDriftveilRegulationLevel(project, "repeatable");
      const exported = await exportModifiedRom(project);
      const rom = new NintendoDSRom(exported, { fileData: "view" });
      const overlay = rom.loadArm9Overlays([DRIFTVEIL_OVERLAY]).get(DRIFTVEIL_OVERLAY)!.data;
      expect(readU16(overlay, 0x80c)).toBe(0xd001);
      expect(readU16(overlay, 0x810)).toBe(0xe003);
      expect(rom.filenames.idOf("patches/PwtDriftveilLevels" + project.session.baseVersion + ".dll")).toBeUndefined();
      expect(project.codeInjection?.pmc).toBeUndefined();
    }, 90000);
    it.runIf(romFixtureExists(fixture))(`uses edited regulation data independently on ${name} 2`, async () => {
      const bytes = new Uint8Array(readFileSync(fixture));
      const rom = new NintendoDSRom(bytes, { fileData: "view" });
      const load = async (data: Uint8Array) => {
        const p = await loadProjectFromRomBytes(data, "test.nds", { selectedNarcs: ["regulations", "message_texts"] });
        p.originalRomBytes = data;
        return p;
      };
      const project = await load(bytes);
      loadDriftveilLevelOverlay(project, rom);
      const vanilla = project.overlays[DRIFTVEIL_OVERLAY]!.slice();
      expect(readsDriftveilRegulation(project, "firstVisit")).toBe(false);
      expect(readsDriftveilRegulation(project, "repeatable")).toBe(false);

      updateFacilityRegulationField(project, 37, "levelRange", 4);
      materializeDriftveilLevels(project, rom);
      expect(project.overlays[DRIFTVEIL_OVERLAY]).toEqual(vanilla);

      updateFacilityRegulationField(project, 37, "level", 36);
      materializeDriftveilLevels(project, rom);
      const first = project.overlays[DRIFTVEIL_OVERLAY]!;
      expect(readU16(first, 0x80c)).toBe(0xd005);
      expect(readU16(first, 0x810)).toBe(0xd103);
      expect(readsDriftveilRegulation(project, "firstVisit")).toBe(true);
      expect(readsDriftveilRegulation(project, "repeatable")).toBe(false);

      updateFacilityRegulationField(project, 29, "level", 42);
      materializeDriftveilLevels(project, rom);
      const both = project.overlays[DRIFTVEIL_OVERLAY]!;
      expect(readU16(both, 0x810)).toBe(0xe003);
      expect([...both.keys()].filter(i => both[i] !== vanilla[i])).toEqual([0x80c, 0x811]);
      expect(project.patches?.dirtyOverlayIds).toContain(DRIFTVEIL_OVERLAY);

      // Six-Pokémon PWT hooks the return immediately after these branches.
      vi.stubGlobal("fetch", async (url: URL) => new Response(readFileSync(new URL(String(url)))));
      try {
        await installPwtSixPokemon(project);
        const exported = await exportModifiedRom(project);
        const imported = await load(exported);
        loadDriftveilLevelOverlay(imported, new NintendoDSRom(exported, { fileData: "view" }));
        expect(readsDriftveilRegulation(imported, "firstVisit")).toBe(true);
        expect(readsDriftveilRegulation(imported, "repeatable")).toBe(true);
        expect(getFacilityRegulationRecord(imported, 37)).toMatchObject({ level: 36, levelRange: 4 });
        expect(getFacilityRegulationRecord(imported, 29).level).toBe(42);
        expect(getFacilityRegulationRecord(imported, 30).level).toBe(50);
        expect(getPwtSixPokemonStatus(imported)).toBe("installed");
      } finally { vi.unstubAllGlobals(); }
    }, 90000);
  }
});
