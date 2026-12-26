import { simulateBattleCamera } from "./battleCameraSimulator";
import { ORBIT_COUNT, writeOrbit, writeTide, isExperimentalEmitter, type Orbit, type Tide } from "./guidedParticles";
import { requireAnimationAccess } from "./aiFeatureAccess";
import type { MoveAnimationPreview } from "./moveAnimationPreviewModel";
import type { SplParticlePose } from "./splEmitterSimulator";

type Controller = {
  memory: WebAssembly.Memory;
  resource(): number;
  view(): number;
  trig_table(): number;
  formation(age: number, life: number, count: number, ...points: number[]): number;
  guide(age: number, life: number): number;
};

export type OrbitGuide = ReturnType<typeof createOrbitGuide>;

export function createOrbitGuide(module: WebAssembly.Module) {
  const api = new WebAssembly.Instance(module).exports as unknown as Controller;
  const trig = new Int16Array(api.memory.buffer, api.trig_table(), 8192);
  for (let i = 0; i < 4096; i++) {
    const radians = i * Math.PI / 2048;
    trig[2*i] = Math.round(Math.sin(radians) * 4096);
    trig[2*i+1] = Math.round(Math.cos(radians) * 4096);
  }
  const header = new Uint8Array(api.memory.buffer, api.resource(), 88);
  const matrix = new Int32Array(api.memory.buffer, api.view(), 12);
  const bytes = new DataView(api.memory.buffer);
  return (orbit: Orbit | Tide, opacity: number, age: number, life: number, rotation: number[], particles: SplParticlePose[], origin = [0,0,0], target = origin) => {
    if (orbit.kind === "tide") writeTide(header, orbit);
    else writeOrbit(header, orbit);
    header[69] = Math.round(opacity * 31);
    matrix.set(rotation);
    let p = orbit.kind === "tide"
      ? api.formation(age, life, particles.length, ...[...origin, ...target].map(x => Math.round(x * 4096)))
      : api.guide(age, life);
    if (!p) return false;
    for (let i = 0; i < Math.min(particles.length, ORBIT_COUNT); ++i) {
      const particle = particles[i];
      particle.position = [bytes.getInt32(p+8, true)/4096, bytes.getInt32(p+12, true)/4096, bytes.getInt32(p+16, true)/4096];
      particle.rotation = bytes.getUint16(p+32, true) * Math.PI / 32768;
      particle.baseAlpha = (bytes.getUint16(p+46, true) & 31) / 31;
      particle.baseScale = bytes.getInt32(p+48, true)/4096;
      particle.animScale = bytes.getInt16(p+52, true)/4096;
      p = bytes.getUint32(p, true);
    }
    return true;
  };
}

// Columns of the game's world-to-view rotation, in Nitro's 20.12 format.
export function orbitViewRotation(preview: MoveAnimationPreview, frame: number): number[] {
  const { position, lookAt, shake } = simulateBattleCamera(preview.timeline, frame, preview.battleEnvironment?.swappedSides);
  const x = position[0] + shake[0]*12 - lookAt[0], y = position[1] + shake[1]*8 - lookAt[1], z = position[2] - lookAt[2];
  const h = Math.hypot(x, z) || 1, d = Math.hypot(x, y, z) || 1;
  const r = [z/h, -x*y/(h*d), x/d, 0, h/d, y/d, -x/h, -y*z/(h*d), z/d];
  for (let i = 0; i < 3; i++) r.push(-r[i]*(x+lookAt[0]) - r[i+3]*(y+lookAt[1]) - r[i+6]*(z+lookAt[2]));
  return r.map(n => Math.round(n*4096));
}

let guide: Promise<OrbitGuide> | undefined;
async function loadGuide() {
  const response = await fetch(new URL("../assets/codeinjection/guidedParticles.wasm", import.meta.url));
  if (!response.ok) throw new Error("Could not load the guided particle preview.");
  return createOrbitGuide(await WebAssembly.compile(await response.arrayBuffer()));
}

export async function prepareOrbitPreview(preview: MoveAnimationPreview) {
  // A bank can be shared with unrelated moves. Only enable the guided
  // renderer and timing for scripts that actually request a tagged emitter.
  let guided = false;
  for (const e of preview.timeline) {
    if (e.spaId === undefined || e.resourceId === undefined) continue;
    const resources = preview.spaArchives.get(e.spaId)?.resources;
    const r = resources?.[e.resourceId] ?? resources?.[0];
    if (!isExperimentalEmitter(r)) continue;
    requireAnimationAccess();
    if (r?.orbit || r?.tide) {
      guided = true;
      break;
    }
  }
  if (!guided) return;
  preview.orbitGuide = await (guide ??= loadGuide().catch(error => { guide = undefined; throw error; }));
}
