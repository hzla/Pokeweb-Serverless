import { readFileSync } from "node:fs";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { cameraEventDuration, simulateBattleCamera } from "../pokeweb/battleCameraSimulator";
import { simulateGen5BattleSprites } from "../pokeweb/gen5BattleSpriteSimulator";
import { prepareMegaPreview } from "../pokeweb/megaParticlePreview";
import type { MoveAnimationBattleEnvironment } from "../pokeweb/moveAnimationBattleEnvironment";
import { decompileMoveAnimationBytes, parseMoveAnimationScript } from "../pokeweb/moveAnimationModel";
import { buildMoveAnimationPreview, selectMegaCameraCommands } from "../pokeweb/moveAnimationPreviewModel";
import { cuePlaybackRate, extractMoveAnimationSoundCues } from "../ui/moveAnimationTimelineAudio";
import { parseSpaArchive } from "../pokeweb/nitroSpa";
import type { ProjectState } from "../pokeweb/projectStore";
import { megaParticleTag, simulateSplPreview } from "../pokeweb/splEmitterSimulator";

const module = new WebAssembly.Module(new Uint8Array(readFileSync(new URL("../assets/mega/megaParticles.wasm", import.meta.url))));
const files = unzipSync(new Uint8Array(readFileSync(new URL("../assets/mega/megaAnimationBW2.zip", import.meta.url))));
const project = { session: { baseRom: "BW2" } } as ProjectState;

async function fixture(swappedSides = false) {
  const preview = await buildMoveAnimationPreview(project, -1, decompileMoveAnimationBytes(files["animation/script.bin"]), {
    loadSpaArchive: async (_, id) => parseSpaArchive(files[`animation/spa_${id}.bin`]),
  });
  preview.battleEnvironment = { swappedSides } as MoveAnimationBattleEnvironment;
  return preview;
}

describe("BW2 Mega particle preview", () => {
  it("pans once per doubles and triples view position without changing the camera axis or skipping any banks", () => {
    const parsed = parseMoveAnimationScript(decompileMoveAnimationBytes(files["animation/script.bin"]));
    const root = parsed.scripts.get(parsed.headerLabels[0])!;
    const shots = new Set<string>();
    for (const [rule, slots] of [[0, 2], [1, 4], [2, 6], [3, 2]]) {
      const multi = rule === 1 || rule === 2;
      for (let i = 0; i < slots; i++) {
        const commands = selectMegaCameraCommands(root, rule, multi ? i + 2 : i);
        const cameras = commands.filter(c => c.name === "AdjustCamera");
        expect(cameras).toHaveLength(1);
        const [mode, x, y, z, tx, ty, tz, duration] = cameras[0].params;
        expect([x - tx, y - ty, z - tz]).toEqual([36864, 22324, 86016]);
        if (multi) {
          expect([mode, duration]).toEqual([1, 18]);
          shots.add([tx, tz].join(","));
        } else expect([mode, tx, ty, tz, duration]).toEqual([0, 0, 8806, 0, 1]);
        expect(commands.filter(c => c.name === "LoadSPA")).toHaveLength(5);
        expect(commands.filter(c => c.name === "MoveCamera").map(c => c.params)).toEqual([[1, 8, 28, 0, 0]]);
      }
    }
    expect(shots.size).toBe(10);
  });

  it("shakes the wide shot through the reveal and settles before the original camera return", async () => {
    const preview = await fixture();
    await prepareMegaPreview(project, preview, module);
    const shakes = preview.timeline.filter(event => event.command === "ShakeScreen");
    expect(shakes.map(({ frame, params: [axis, amplitude] }) => [frame, axis, amplitude])).toEqual([
      [17, 0, 320], [113, 1, 384], [186, 0, 819], [238, 0, 819],
      [272, 0, 819], [296, 1, 1229], [336, 0, 320],
    ]);
    const reset = preview.timeline.find(event => event.command === "MoveCamera")!;
    expect(reset.frame).toBe(476);
    expect(preview.frameCount).toBe(505);
    for (const [index, event] of shakes.entries()) {
      const next = shakes[index + 1] ?? reset;
      expect(event.frame + cameraEventDuration(event)).toBeLessThanOrEqual(next.frame);
      const pose = simulateBattleCamera(preview.timeline, event.frame + 2);
      const rest = simulateBattleCamera(preview.timeline, event.frame);
      expect(pose.position).not.toEqual(rest.position);
      for (let axis = 0; axis < 3; axis++) {
        expect(pose.position[axis] - pose.lookAt[axis]).toBeCloseTo(rest.position[axis] - rest.lookAt[axis]);
      }
    }
    expect(simulateBattleCamera(preview.timeline, reset.frame - 1).shake).toEqual([0, 0]);
  });

  it("ignores ordinary moves, BW1 and untagged legacy effects", async () => {
    const p = await fixture();
    const original = structuredClone(p.timeline);
    p.moveId = 1;
    await prepareMegaPreview(project, p, module);
    expect(p.mega).toBeUndefined();
    p.moveId = -1;
    await prepareMegaPreview({ session: { baseRom: "BW" } } as ProjectState, p, module);
    expect(p.mega).toBeUndefined();
    for (const bank of p.spaArchives.values()) for (const r of bank.resources) r.rawHeader?.fill(0, 84, 88);
    await prepareMegaPreview(project, p, module);
    expect(p.mega).toBeUndefined();
    expect(p.timeline).toEqual(original);
  });

  it.each([false, true])("seeks the tagged lists on the singles clock, swapped=%s", async swapped => {
    const p = await fixture(swapped);
    await prepareMegaPreview(project, p, module);
    await prepareMegaPreview(project, p, module);
    expect(p.mega?.refresh).toBe(190);
    expect(p.timeline.filter(e => e.command === "AdjustCamera")).toHaveLength(1);
    const cries = extractMoveAnimationSoundCues(p.timeline, 448).filter(cue => cue.crySpeciesId !== undefined);
    expect(cries).toHaveLength(1);
    expect(cries[0]).toMatchObject({ crySpeciesId: 448, frame: 333, volume: 127 });
    expect(cuePlaybackRate(cries[0])).toBeCloseTo(2 ** (-1 / 12), 3);
    const id = (kind: number) => p.timeline.find(e => e.spaId !== undefined && e.resourceId !== undefined &&
      megaParticleTag(p.spaArchives.get(e.spaId)?.resources[e.resourceId]) === 0x4d47a100 + kind)!.id;
    const layer = (kind: number, tick: number) => {
      const event = id(kind);
      return simulateSplPreview(p, tick).filter(a => a.eventId === event);
    };
    const plates = layer(0, 50);
    expect(plates.length).toBe(12);
    expect(plates.some(a => a.sourceScaleX < 0)).toBe(true);
    expect(plates.every(a => swapped ? a.position[2] < 0 : a.position[2] > 0)).toBe(true);
    expect(layer(15, 140)).toHaveLength(48);
    expect(layer(13, 114).length).toBeGreaterThan(32);
    expect(simulateSplPreview(p, 193)).toEqual(simulateSplPreview(p, 190));
    for (const [tick, texture] of [[190, 2], [248, 3], [272, 4]]) {
      const before = layer(16, tick - 1)[0];
      const after = layer(16, tick)[0];
      expect(before.textureIndex).toBe(texture - 1);
      expect(after.textureIndex).toBe(texture);
      expect(after.sourceScaleX).toBeGreaterThan(before.sourceScaleX);
    }
    expect(layer(33, 299)).toHaveLength(0);
    expect(layer(33, 300)[0]).toMatchObject({ alpha: 1, screenWash: true, sourceScaleX: 14.5 });
    expect(layer(33, 333)).toHaveLength(0);
    expect(layer(28, 310)).toHaveLength(44);
    expect(layer(32, 377).length).toBeGreaterThan(30);
    const user = (frame: number) => simulateGen5BattleSprites(p.timeline, frame, swapped).user;
    expect(user(298).visible).toBe(false);
    expect(user(317)).toMatchObject({ visible: true, palette: { evy: 16, color: [31, 31, 31] } });
    expect(user(326).palette.evy).toBeGreaterThan(0);
    expect(user(326).palette.evy).toBeLessThan(16);
    expect(user(336).palette.evy).toBe(0);
    expect(layer(0, 50)).toEqual(plates);
    expect(simulateSplPreview(p, 490)).toHaveLength(0);
  });

  it("uses edited resources and relocated SPA IDs, including the texture frame table", async () => {
    const p = await fixture();
    const bank = p.spaArchives.get(767)!;
    p.spaArchives.delete(767);
    p.spaArchives.set(910, bank);
    p.spaIds = p.spaIds.map(id => id === 767 ? 910 : id);
    for (const event of p.timeline) if (event.spaId === 767) event.spaId = 910;
    const shell = bank.resources[2];
    shell.texAnim!.textures[1] = 4;
    await prepareMegaPreview(project, p, module);
    const id = p.timeline.find(e => e.spaId === 910 && e.resourceId === 2)!.id;
    expect(simulateSplPreview(p, 190).find(p => p.eventId === id)?.textureIndex).toBe(4);
    shell.startDelayFrames++;
    expect(simulateSplPreview(p, 190).find(p => p.eventId === id)?.textureIndex).toBe(1);
  });
});
