import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TIDE_LAYERS } from "../pokeweb/guidedParticles";
import { compileMoveAnimation, decompileMoveAnimationBytes, formatMoveAnimationScriptParameters } from "../pokeweb/moveAnimationModel";
import type { MoveAnimationBattleEnvironment } from "../pokeweb/moveAnimationBattleEnvironment";
import { buildMoveAnimationPreview } from "../pokeweb/moveAnimationPreviewModel";
import { getGen5BattleSpaWorkspaceBytes, parseSpaArchive, serializeSpaArchive } from "../pokeweb/nitroSpa";
import { loadOriginPulse, ORIGIN_PULSE_DURATION, originPulseScript, syncFormation, upgradeOriginPulseTiming } from "../pokeweb/originPulsePreset";
import type { ProjectState } from "../pokeweb/projectStore";
import { createOrbitGuide } from "../pokeweb/guidedParticlePreview";
import { simulateSplPreview, type SplParticlePose } from "../pokeweb/splEmitterSimulator";

const read = (name: string) => new Uint8Array(readFileSync(new URL("../assets/codeinjection/" + name, import.meta.url)));
const bytes = read("originPulse.spa");
const project = { session: { baseRom: "BW2", baseVersion: "W2" }, romInfo: { idCode: "IRDO" } } as ProjectState;
afterEach(() => vi.unstubAllGlobals());

describe("Origin Pulse", () => {
  it("loads a native bank within the SPL limits and preserves each brush and tag", async () => {
    vi.stubGlobal("fetch", async () => new Response(bytes));
    const bank = await loadOriginPulse();
    expect(bank.resources.map(r => r.tide?.layer)).toEqual(TIDE_LAYERS.map((_, i) => i));
    expect(bank.textures).toHaveLength(12);
    expect(bank.resources[5].textureIndex).not.toBe(bank.resources[4].textureIndex);
    expect(bank.resources[5].tide!.arc).toBe(0);
    expect(bank.textures.every(t => t.format === 6)).toBe(true);
    expect(bank.resources.reduce((n, r) => n + r.emissionCount, 0)).toBe(183);
    expect(bank.resources.every(r => r.selfMaintaining && r.emitterLifeFrames === 1 && r.emissionCount <= 48)).toBe(true);
    expect(getGen5BattleSpaWorkspaceBytes(bytes)).toBeLessThanOrEqual(0x4800);
    expect(serializeSpaArchive(bank)).toEqual(bytes);
  });

  it("keeps both vortex discs on the same camera rays when clearing the floor", () => {
    const bank = parseSpaArchive(bytes);
    const disc = bank.resources[0].tide!;
    expect(disc).toMatchObject({ foreground: 1, after: 0, keyA: 196 });
    expect(bank.resources.slice(1).every(r => r.tide?.foreground === 0)).toBe(true);
    const guide = createOrbitGuide(new WebAssembly.Module(read("guidedParticles.wasm")));
    const sample = (foreground: number) => {
      const poses = [{}, {}] as SplParticlePose[];
      const view = [4096,0,0, 0,4096,0, 0,0,4096, -4096,8192,-73728];
      expect(guide({ ...disc, foreground, keyB: 0 }, 1, 97, 184, view, poses, [0,0,0], [7,2,-8])).toBe(true);
      return poses;
    };
    const floor = sample(0), front = sample(1);
    for (const [i, p] of front.entries()) {
      expect(p.baseScale).toBeGreaterThan(0);
      const radius = i ? Math.floor(disc.keyA * 3/8) : disc.keyA;
      expect(p.baseScale).toBeCloseTo(radius / 16 * 3/8, 3);
      expect(p.rotation).toBe(floor[i].rotation);
      expect(p.baseAlpha).toBe(floor[i].baseAlpha);
      for (const [axis, offset] of [-1, 2, -18].entries())
        expect(p.position[axis] + offset).toBeCloseTo((floor[i].position[axis] + offset) * 3/8, 3);
    }
  });

  it("only upgrades the unmodified battlefield preset to the full-screen vortex", () => {
    const bank = parseSpaArchive(bytes);
    Object.assign(bank.resources[0].tide!, { keyA: 168, foreground: 0 });
    bank.resources[0].baseAlpha = 29/31;
    expect(serializeSpaArchive(upgradeOriginPulseTiming(bank))).toEqual(bytes);
    bank.resources[5].tide!.size = 80;
    expect(upgradeOriginPulseTiming(bank)).toBe(bank);
  });

  it("recycles beam slots for foam and keeps the dome clock active until cleanup", () => {
    const bank = parseSpaArchive(bytes);
    const order = [...originPulseScript(739).matchAll(/^Emit 739, (\d+),/gm)].map(m => Number(m[1])).reverse();
    const batches = order.map((id, lead) => {
      const r = bank.resources[id];
      const start = r.startDelayFrames - lead;
      const end = start + r.particleLifeFrames - (r.startDelayFrames ? 0 : 1);
      return { start, end, count: r.emissionCount };
    });
    expect(batches[0]).toEqual({ start: 0, end: 365, count: 1 });
    expect(batches[order.indexOf(5)].end).toBeLessThan(batches[order.indexOf(8)].start);
    const slots = Array.from({ length: ORIGIN_PULSE_DURATION }, (_, tick) =>
      batches.reduce((sum, b) => sum + (tick >= b.start && tick < b.end ? b.count : 0), 0));
    expect(Math.max(...slots)).toBe(141);
    expect(slots.at(-1)).toBe(0);
  });

  it("upgrades the original timing without overwriting a custom schedule or brush settings", () => {
    const bank = parseSpaArchive(bytes);
    const old = parseSpaArchive(bytes);
    for (const r of old.resources) Object.assign(r, { startDelayFrames: 0, particleLifeFrames: 366, selfMaintaining: false });
    old.resources[5].tide!.size = 80;
    const upgraded = upgradeOriginPulseTiming(old);
    expect(upgraded.resources.map(r => [r.startDelayFrames, r.particleLifeFrames])).toEqual(
      bank.resources.map(r => [r.startDelayFrames, r.particleLifeFrames]));
    expect(upgraded.resources[5].tide!.size).toBe(80);
    expect(upgradeOriginPulseTiming(upgraded)).toBe(upgraded);
    old.resources[3].startDelayFrames = 10;
    expect(upgradeOriginPulseTiming(old)).toBe(old);
  });

  it("compiles and reopens a script using an allocated SPA slot in either editor mode", () => {
    const script = originPulseScript(814);
    expect(script.match(/^Emit 814,/gm)).toHaveLength(13);
    expect(script.match(/^Emit .+$/gm)?.at(-1)).toContain("814, 7, DEFENDER");
    const compiled = compileMoveAnimation(project, 352, script);
    for (const format of ["semantic", "numeric"] as const) {
      const formatted = formatMoveAnimationScriptParameters(decompileMoveAnimationBytes(compiled), format);
      expect(compileMoveAnimation(project, 352, formatted)).toEqual(compiled);
    }
    expect(() => originPulseScript(-1)).toThrow();
  });

  it("links sites and jets but keeps the dome independent across an SPA round trip", () => {
    const bank = parseSpaArchive(bytes);
    const orb = bank.resources[3].tide!;
    Object.assign(orb, { arc: -19, radius: 27, turns: -0.75, size: 77 });
    for (const key of ["arc", "radius", "turns", "size"]) syncFormation(bank, orb, key);
    const saved = parseSpaArchive(serializeSpaArchive(bank));
    expect(saved.resources[5].tide).toMatchObject({ arc: -19, radius: 27, turns: -0.75, size: 64 });
    expect(saved.resources[7].tide!.radius).toBe(43);
    expect(saved.resources[3].tide!.size).toBe(77);
  });

  it("seeks through the actual formation on either side and updates a paused volley", async () => {
    vi.stubGlobal("fetch", async () => new Response(read("guidedParticles.wasm")));
    const bank = parseSpaArchive(bytes);
    const options = { loadSpaArchive: async () => bank };
    const script = originPulseScript(739);
    const preview = await buildMoveAnimationPreview(project, 352, script, options);
    expect(preview.orbitGuide).toBeDefined();
    expect(preview.frameCount).toBeGreaterThanOrEqual(399);
    expect(preview.timeline.filter(e => e.command === "MoveCamera").map(e => e.frame)).toEqual([0, 150, 205, 356]);
    preview.battleEnvironment = { swappedSides: false } as MoveAnimationBattleEnvironment;
    const visible = (frame: number, layer: number) => simulateSplPreview(preview, frame)
      .filter(p => p.resourceIndex === layer && p.alpha > 0);
    const orbs = visible(105, 3);
    expect(orbs).toHaveLength(7);
    expect(visible(105, 5)).toHaveLength(0);
    // The charging orbs remain in place while the vortex spins and the jets travel.
    for (const frame of [146, 185, 201]) {
      const emitters = visible(frame, 3);
      expect(emitters).toHaveLength(7);
      emitters.forEach((p, i) => p.position.forEach((x, k) => expect(x).toBeCloseTo(orbs[i].position[k], 2)));
    }
    expect(visible(178, 5)).toHaveLength(0);
    expect(visible(180, 5).length).toBeGreaterThan(0);
    expect(visible(183, 12)).toHaveLength(0);
    expect(visible(184, 12)).toHaveLength(4);
    expect(visible(185, 12)).toHaveLength(7);
    expect(preview.timeline.find(e => e.command === "ChangeColor")?.frame).toBe(184);
    expect(preview.timeline.some(e => e.command === "PlaySound" && e.params[3] === 184)).toBe(true);
    expect(visible(232, 5)).toHaveLength(0);
    expect(visible(230, 3)).toHaveLength(0);
    expect(visible(230, 12).length).toBeGreaterThan(3);
    expect(visible(280, 12)).toHaveLength(0);
    const jets = visible(201, 5);
    expect(jets).toHaveLength(42);
    // Adjacent segment centres must be collinear when the arc slider is zero.
    for (let i = 0; i < jets.length; i += 6) {
      const a = jets[i].position, b = jets[i + 5].position;
      for (let j = 1; j < 5; j++) {
        jets[i + j].position.forEach((value, k) => {
          expect(Math.abs(value - (a[k] + (b[k] - a[k]) * j / 5))).toBeLessThan(0.01);
        });
      }
    }
    const narrow = visible(224, 5);
    expect(jets[0].sourceScaleY).toBeGreaterThan(narrow[0].sourceScaleY * 1.8);
    const beam = bank.resources[5].tide!;
    beam.size = 48;
    const changed = visible(201, 5);
    expect(changed.map(j => j.position)).toEqual(jets.map(j => j.position));
    expect(changed[0].sourceScaleY).toBeCloseTo(jets[0].sourceScaleY * 0.75, 2);
    beam.size = 64;
    expect(visible(301, 7)).toHaveLength(1);
    expect(visible(333, 8).length).toBeGreaterThan(10);
    expect(visible(365, 8)).toHaveLength(0);
    expect(visible(105, 3)).toEqual(orbs);
    bank.resources[5].tide!.arc = 38;
    expect(visible(201, 5)[0].position).not.toEqual(jets[0].position);
    preview.battleEnvironment.swappedSides = true;
    expect(visible(105, 3)[0].position).not.toEqual(orbs[0].position);
    expect(visible(301, 7)).toHaveLength(1);
    const delayed = await buildMoveAnimationPreview(project, 352, script.replace("Emit 739, 7,", "Wait 15\nEmit 739, 7,"), options);
    delayed.battleEnvironment = { swappedSides: false } as MoveAnimationBattleEnvironment;
    expect(simulateSplPreview(delayed, 12)).toHaveLength(0);
    expect(simulateSplPreview(delayed, 120).filter(p => p.resourceIndex === 3).map(p => p.position)).toEqual(orbs.map(p => p.position));
  });
});
