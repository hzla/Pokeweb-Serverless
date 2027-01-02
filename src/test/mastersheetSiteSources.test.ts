import { describe, expect, it, vi } from "vitest";
import type { MastersheetBundle } from "../pokeweb/mastersheetBundle";
import type { ProjectState } from "../pokeweb/projectStore";
import { makePaddedRom } from "./fixtures/projectRom";
import { siteImageSources } from "../mastersheetViewer/siteSources";

const terrain = new Uint8Array([10, 20]);
const npcs = [{ objCode: 3, x: 1 }, { objCode: 5, x: 2 }];
vi.mock("../pokeweb/map3dModel", async (actual) => ({
  ...await actual<typeof import("../pokeweb/map3dModel")>(),
  map3dSnapshotInputs: async () => ({ terrain, npcs, actor: (id: number) => [id], preset: 0, boundary: 0 }),
}));

describe("website image fingerprints", () => {
  it("tracks terrain and placements separately from party changes and unrelated NPCs", async () => {
    const project = { originalRomBytes: makePaddedRom(), session: { baseVersion: "B2" } } as ProjectState;
    const trainer = { placements: [{ zoneId: 1, objCode: 3, tileX: 1, zoneName: "Route" }], party: [{ level: 5 }] };
    const bundle = { trainers: { 8: trainer } } as unknown as MastersheetBundle;
    const read = async () => {
      const source = siteImageSources(project, bundle);
      return { scene: await source("scenes/trainer-8.webp"), map: await source("maps/zone-1.webp") };
    };
    const first = await read();
    trainer.party[0].level++;
    trainer.placements[0].zoneName = "Renamed";
    expect(await read()).toEqual(first);
    npcs[1].x++;
    const other = await read();
    expect(other.scene).toBe(first.scene);
    expect(other.map).not.toBe(first.map);
    trainer.placements[0].tileX++;
    npcs[0].x++;
    const moved = await read();
    expect(moved.scene).not.toBe(other.scene);
    expect(moved.map).not.toBe(other.map);
    terrain[0]++;
    const edited = await read();
    expect(edited.scene).not.toBe(moved.scene);
    expect(edited.map).not.toBe(moved.map);
  });
});
