import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { exportModifiedRom } from "../pokeweb/exportRom";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { installPwtPatch, pwtPatchStatus } from "../pokeweb/pwtExpansion";
import { checkRanks, defaultRanks, quotaIndex, rankQuotas } from "../pokeweb/pwtMatchmaking";
import {
  createPwtTeam, ensurePwtArchives, getTournamentTrainers, setPwtQuotas, updatePwtTrainerField,
} from "../pokeweb/pwtModel";
import { romFixtureExists } from "./romFixtures";

describe("Custom PWT Matchmaking", () => {
  it("keeps first visit separate and requires seven slots with three possible opponents", () => {
    expect(defaultRanks(4)).toEqual([4,1,2,0,0,0,0]);
    expect(defaultRanks(11)).toEqual([4,0,1,1,1,0,0]);
    expect(() => checkRanks([4,1,1,0,0,0,0])).toThrow(/seven/);
    expect(() => checkRanks([5,1,1,0,0,0,0])).toThrow(/three/);
    expect(() => checkRanks([3,1.5,1.5,1,0,0,0])).toThrow(/seven/);
    expect(() => quotaIndex(3)).toThrow();
    expect(() => quotaIndex(2)).toThrow();
    expect(quotaIndex(2,16)).toBe(32);
  });

  for (const name of ["black", "white"]) {
    const fixture = new URL(`../../../clean${name}2.nds`, import.meta.url);
    it.runIf(romFixtureExists(fixture))(`round-trips rank selection on ${name} 2`, async () => {
      vi.stubGlobal("fetch", async (url: URL) => new Response(readFileSync(new URL(String(url)))));
      try {
        const load = async (bytes: Uint8Array) => {
          const project = await loadProjectFromRomBytes(bytes, "test.nds", { selectedNarcs: ["message_texts"] });
          project.originalRomBytes = bytes;
          await ensurePwtArchives(project);
          return project;
        };
        const project = await load(new Uint8Array(readFileSync(fixture)));
        await installPwtPatch(project, "PwtMatchmaking");
        await installPwtPatch(project, "ExpandedChampions");
        const counts = [3,1,2,1,0,0,0];
        await expect(setPwtQuotas(project, 4, undefined, counts)).rejects.toThrow(/Rank 4/);
        createPwtTeam(project, "regular", 53, "masters");
        updatePwtTrainerField(project, 53, "tournament_4", true);
        await setPwtQuotas(project, 4, undefined, counts);
        await setPwtQuotas(project, 1, undefined, [0,0,0,7,0,0,0]);
        await setPwtQuotas(project, 2, 0, [4,0,3,0,0,0,0]);
        const imported = await load(await exportModifiedRom(project));
        expect(rankQuotas(imported, 4)).toEqual(counts);
        expect(getTournamentTrainers(imported, 4).filter(t => t.rank === 4).map(t => t.index)).toEqual([53]);
        expect(rankQuotas(imported, 2, 0)).toEqual([4,0,3,0,0,0,0]);
        expect(rankQuotas(imported, 2, 1)).toBeUndefined();
        expect(rankQuotas(imported, 1)).toEqual([0,0,0,7,0,0,0]);
        await setPwtQuotas(imported, 1);
        expect(rankQuotas(imported, 1)).toBeUndefined();
        expect(pwtPatchStatus(imported, "ExpandedChampions")).toBe("installed");
        updatePwtTrainerField(imported, 53, "tournament_4", false);
        await expect(exportModifiedRom(imported)).rejects.toThrow(/Driftveil needs 1 rank 4/);
      } finally {
        vi.unstubAllGlobals();
      }
    }, 90000);
  }
});
