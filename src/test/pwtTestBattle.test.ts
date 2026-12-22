import { readFileSync } from "node:fs";
import { afterEach, expect, it, vi } from "vitest";
import { readU16 } from "../nds/binary";
import { NARC } from "../nds/narc";
import { NintendoDSRom } from "../nds/rom";
import { loadProjectFromRomBytes } from "../pokeweb/loader";
import { installPwtPatch } from "../pokeweb/pwtExpansion";
import { addPwtTrainer, ensurePwtArchives, getPwtTrainer, TYPE_ANY } from "../pokeweb/pwtModel";
import { buildPwtTestBattle } from "../pokeweb/pwtTestBattle";
import { defaultPwtTestCup } from "../ui/pwtEditor";
import { romFixtureExists } from "./romFixtures";

afterEach(() => vi.unstubAllGlobals());

it("uses the tournament the trainer came from even with a different team tab selected", () => {
  const trainer = { tournaments: [4, 5, 10, 2], expertType: TYPE_ANY, type: 3 };
  expect(defaultPwtTestCup(trainer, "t5", "masters")).toBe("5");
  expect(defaultPwtTestCup(trainer, "t2-11", "regular")).toBe("2-11");
  expect(defaultPwtTestCup(trainer, "t2-0", "masters")).toBe("2-0");
  expect(defaultPwtTestCup(trainer, "all", "masters")).toBe("10");
  expect(defaultPwtTestCup({ ...trainer, tournaments: [] }, "unused", "regular")).toBe("4");
});

for (const version of ["black", "white"]) {
  const fixture = new URL(`../../../clean${version}2.nds`, import.meta.url);
  it.runIf(romFixtureExists(fixture))(`stages an added trainer only in the temporary ${version} 2 PWT battle`, async () => {
    vi.stubGlobal("fetch", async (url: URL) => new Response(readFileSync(url)));
    const bytes = new Uint8Array(readFileSync(fixture));
    const project = await loadProjectFromRomBytes(bytes, "test.nds", { selectedNarcs: ["message_texts"] });
    project.originalRomBytes = bytes;
    await ensurePwtArchives(project);
    if (version === "black") {
      await installPwtPatch(project, "PwtMatchmaking");
      await installPwtPatch(project, "ExpandedChampions");
    }
    const trainerId = addPwtTrainer(project, 53);
    const before = getPwtTrainer(project, trainerId);
    const dirty = project.patches?.dirtyOverlayIds.slice();
    const scripts = project.narcs.scripts;
    const tournamentId = version === "black" ? 2 : 1;
    const { romBytes, saveBytes } = await buildPwtTestBattle(project, { trainerId, tournamentId, expertType: 11 });
    const rom = new NintendoDSRom(romBytes, { fileData: "view" });
    const overlays = rom.loadArm9Overlays([55, 135]);
    const staged = new NARC(rom.getFileByName("a/0/5/6")).files;
    expect(readU16(staged[1277], 0x170)).toBe(tournamentId);
    expect(readU16(staged[1277], 0x178)).toBe(tournamentId === 2 ? 11 : 0);
    expect(readU16(staged[1278], 0x25a)).toBe(1003);
    expect(readU16(overlays.get(135)!.data, 0x61e)).toBe(0x2000 + trainerId);
    expect(readU16(overlays.get(55)!.data, 0x6de)).toBe(0x1c21);
    expect(saveBytes.length).toBeGreaterThan(512 * 1024);
    expect(getPwtTrainer(project, trainerId)).toEqual(before);
    expect(project.patches?.dirtyOverlayIds).toEqual(dirty);
    expect(project.narcs.scripts).toBe(scripts);
  }, 90000);
}
